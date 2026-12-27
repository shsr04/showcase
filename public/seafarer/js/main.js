import * as THREE from 'three';
import { SITE, WIND, windToward, currentVec } from './config.js';
import { OceanGPU } from './oceanGPU.js';
import { OceanCPU } from './oceanCPU.js';
import { spectrumStats } from './spectrum.js';
import { SkyDome, skyUniforms, sunTransmittance } from './sky.js';
import { Water } from './water.js';
import { solarPosition } from './sun.js';
import { ShipModel } from './shipModel.js';
import { ShipPhysics } from './physics.js';
import { Wind, noise2 } from './wind.js';
import { WakeField, Effects } from './fx.js';
import { HullFootprint } from './footprint.js';
import { WaveSim } from './wavesim.js';
import { ShipReflection, ShipRefraction, REFLECT_LAYER, REFRACT_LAYER } from './reflection.js';
import { HullRunup } from './runup.js';
import { Drops, HullJets } from './drops.js';
import { SeaAudio } from './audio.js';
import { HULL, sStern } from './hull.js';
import { MASTS } from './rig.js';
import { AdaptiveResolution } from './adaptive.js';
import { Perf } from './perf.js';
import { DeckWater } from './deckwater.js';
import { DeckWaterView } from './deckwaterView.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
// Note: Adaptive resolution: the drawing buffer shrinks while frames miss 60 fps and grows back while there is headroom.
// Note: Every render target that follows the drawing buffer (mirror, refraction, drops) rescales with it.
const MAX_RATIO = Math.min(window.devicePixelRatio, 1.25);
const adaptive = new AdaptiveResolution({ fixed: params.has('scale'), scale: Number(params.get('scale')) || 1 });
function applyScale() {
  renderer.setPixelRatio(MAX_RATIO * adaptive.scale);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
applyScale();
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

// Note: ?perf shows CPU and GPU time per section; without it the wrappers call straight through.
const perf = params.has('perf') ? new Perf(renderer) : null;
const sec = (label, fn, gpuTimed = false) => (perf ? perf.section(label, fn, gpuTimed) : fn());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.25, 150000);
const stats = spectrumStats();
const gpu = new OceanGPU(renderer);
const ocean = new OceanCPU();
const wind = new Wind();
const skyU = skyUniforms();
const sky = new SkyDome(skyU);
scene.add(sky.mesh);
const water = new Water(gpu, skyU, stats);
scene.add(water.mesh);
const wt = windToward();
water.uniforms.uWindDir.value.set(wt.x, wt.z);
water.uniforms.uGustAmp.value = wind.gustAmp * 2;
const current = currentVec();

const audio = new SeaAudio();
const wake = new WakeField(renderer);
water.uniforms.uWake.value = wake.rt.texture;
water.uniforms.uWakeSize.value = wake.size;
const fx = new Effects(scene, ocean, wind, wake, audio, water.uniforms);

// Note: Ship: visual model hangs from a body group placed at the physics centre of gravity.
const ship = new ShipModel();
let time = Number(params.get('t') || 0);
ocean.update(time);
wind.update(time, 0);
const physics = new ShipPhysics(ocean, wind);
physics.reset(0, 0, Number(params.get('heading') || 75));
if (params.has('sails')) physics.setSailLevel(Number(params.get('sails')));
// Note: The hull pushes on a local wave simulation that the water surface adds to the open-sea spectrum.
const footprint = new HullFootprint(physics);
const waves = new WaveSim(renderer, footprint);
// Note: The incident short waves come from the open-sea cascades, for reflection off the hull.
waves.ocean = gpu;
water.uniforms.uIw.value = waves.texture;
water.uniforms.uIw1.value = waves.texture1;
water.uniforms.uSimL.value = waves.L;
const runup = new HullRunup(physics, ocean, waves);
// Note: Spray is simulated water drops on the GPU, thrown from the hull's contact line and from breaking crests.
const drops = new Drops(renderer, water.uniforms);
scene.add(drops.mesh);
fx.drops = drops;
const jets = new HullJets(runup, physics, drops, fx);
// Note: Water that comes over the rail lies on the decks, runs with the ship's motion and pours back off.
const deck = new DeckWater();
runup.sea = deck;
if (params.has('slap')) runup.slapScale = Math.max(0, Math.min(3, Number(params.get('slap'))));
const deckView = new DeckWaterView(deck, ship.root, drops, physics, renderer, water.uniforms);
// Note: ?deck=0.4 starts with that depth of water in the waist, to look at the deck water without waiting for a sea.
if (params.has('deck')) deck.fill(Math.max(0, Math.min(1, Number(params.get('deck')) || 0.4)));
const body = new THREE.Group();
ship.root.position.set(-physics.cog[0], -physics.cog[1], -physics.cog[2]);
body.add(ship.root);
scene.add(body);
// Note: The ship, its spray and smoke are drawn again into the water's mirror image.
ship.root.traverse((o) => { o.layers.enable(REFLECT_LAYER); o.layers.enable(REFRACT_LAYER); });
for (const m of [fx.spray.mesh, fx.smoke.mesh, drops.mesh]) m.layers.enable(REFLECT_LAYER);
const reflection = new ShipReflection(renderer);
water.uniforms.uRefl.value = reflection.rt.texture;
water.uniforms.uReflMatrix.value = reflection.matrix;
// Note: And once more straight on, for the submerged hull seen through the water.
const refraction = new ShipRefraction(renderer);
water.uniforms.uRefr.value = refraction.rt.texture;
water.uniforms.uRefrDepth.value = refraction.rt.depthTexture;
water.uniforms.uNearFar.value.set(camera.near, camera.far);
// Note: Spindrift haze thickens with the wind above a fresh breeze.
water.uniforms.uHaze.value = Math.max(0, WIND.u10 - 9) / 12000;

// Note: Sun, sky fill and image-based lighting from the same sky model.
const sunLight = new THREE.DirectionalLight(0xffffff, 3);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
Object.assign(sunLight.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 260 });
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.04;
scene.add(sunLight, sunLight.target);
sunLight.layers.enable(REFLECT_LAYER);
sunLight.layers.enable(REFRACT_LAYER);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
const envDome = new SkyDome(skyU);
envDome.mesh.scale.setScalar(50);
envDome.material.uniforms.uNoSun.value = 1;
envScene.add(envDome.mesh);
let envRT = null;
function refreshEnvironment() {
  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(envScene, 0.02, 0.1, 100);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;
}

// Note: Input. A/D steer, W/S make or take in sail, Q/E port or starboard broadside, C cycles cameras.
const keys = new Set();
const input = { helm: 0, portsOpen: null };
let camMode = 0;
const CAM_MODES = ['orbit', 'quarterdeck', 'maintop', 'beakhead'];
const orbit = { yaw: 2.3, pitch: 0.1, dist: 72, targetY: 0 };
const look = { yaw: 0, pitch: 0 };
const broadside = [{ state: 'idle', t: 0 }, { state: 'idle', t: 0 }];
const portsOpen = [0, 0];
input.portsOpen = portsOpen;

function onFirstGesture() { audio.start(); }
window.addEventListener('keydown', (e) => {
  onFirstGesture();
  const k = e.key.toLowerCase();
  if (keys.has(k)) return;
  keys.add(k);
  if (k === 'w' || k === 'arrowup') physics.setSailLevel(physics.sailLevel + 1);
  if (k === 's' || k === 'arrowdown') physics.setSailLevel(physics.sailLevel - 1);
  if (k === 'q') triggerBroadside(1);
  if (k === 'e') triggerBroadside(-1);
  if (k === 'c') { camMode = (camMode + 1) % CAM_MODES.length; look.yaw = 0; look.pitch = 0; }
  if (k === 'b') audio.bell(ship.bellPos ? physics.modelToWorld([ship.bellPos.x, ship.bellPos.y, ship.bellPos.z]) : { x: 0, y: 0, z: 0 }, 4);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
let drag = null;
canvas.addEventListener('pointerdown', (e) => { onFirstGesture(); drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.focus(); });
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag = { x: e.clientX, y: e.clientY };
  if (CAM_MODES[camMode] === 'orbit') {
    orbit.yaw -= dx * 0.005;
    orbit.pitch = Math.max(-0.05, Math.min(1.35, orbit.pitch + dy * 0.004));
  } else {
    look.yaw -= dx * 0.004;
    look.pitch = Math.max(-1.2, Math.min(1.2, look.pitch - dy * 0.004));
  }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  orbit.dist = Math.max(14, Math.min(900, orbit.dist * Math.exp(e.deltaY * 0.001)));
}, { passive: false });

// Note: A broadside opens the lower ports, runs the guns out, fires in ripple and secures the ports again.
function triggerBroadside(side) {
  const b = broadside[side > 0 ? 0 : 1];
  if (b.state !== 'idle') return;
  b.state = 'opening'; b.t = 0;
  portsOpen[side > 0 ? 0 : 1] = 1;
}

function updateBroadsides(dt) {
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const b = broadside[i];
    b.t += dt;
    if (b.state === 'opening' && b.t > 5.5) {
      b.state = 'firing'; b.t = 0;
      const guns = ship.muzzles(side);
      guns.forEach((g, k) => {
        const delay = 0.15 + k * (0.28 + Math.random() * 0.2);
        const at = time + delay;
        const fire = () => {
          const mp = physics.modelToWorld([g.local.x, g.local.y, g.local.z]);
          const muzzle = new THREE.Vector3(mp[0], mp[1], mp[2]);
          const out = physics.toWorld([side, 0, 0]);
          const dir = new THREE.Vector3(out[0] - physics.pos[0], out[1] - physics.pos[1], out[2] - physics.pos[2]);
          return { muzzle, dir };
        };
        fx.pending.push({
          at, get muzzle() { return fire().muzzle; }, get dir() { return fire().dir; },
          shipVel: new THREE.Vector3(physics.vel[0], physics.vel[1], physics.vel[2]),
          onFire: (d) => {
            const { muzzle } = fire();
            // Note: Recoil of a 7 kg shot at 330 m/s plus powder gases, taken up by the breeching.
            physics.applyImpulse([-d.x * 3200, -d.y * 3200, -d.z * 3200], [muzzle.x, muzzle.y, muzzle.z]);
            audio.cannon(muzzle);
            if (g.kind === 'lower') g.ref.recoil = 0.9; else g.ref.recoil = 0.8;
          },
        });
      });
    } else if (b.state === 'firing' && b.t > 14) {
      b.state = 'securing'; b.t = 0; portsOpen[i] = 0;
    } else if (b.state === 'securing' && b.t > 40) {
      // Note: Sponging, loading and running out a heavy gun took the better part of a minute.
      b.state = 'idle';
    }
  }
}

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const camTarget = new THREE.Vector3(physics.pos[0], physics.pos[1] + 8, physics.pos[2]);
let lastHeading = physics.metrics.heading || 75;

function updateCamera(dt) {
  const mode = CAM_MODES[camMode];
  body.updateMatrixWorld(true);
  if (mode === 'orbit') {
    const hd = physics.metrics.heading;
    let dh = hd - lastHeading;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    lastHeading = hd;
    // Note: The orbit swings with the ship's heading so turns keep the framing.
    orbit.yaw -= dh * Math.PI / 180;
    const tx = physics.pos[0], tz = physics.pos[2];
    orbit.targetY += ((physics.pos[1] + 9) - orbit.targetY) * Math.min(1, dt / 2.5);
    camTarget.set(tx, orbit.targetY, tz);
    const d = orbit.dist;
    camera.position.set(tx + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * d, orbit.targetY + Math.sin(orbit.pitch) * d, tz + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * d);
    const h = ocean.height(camera.position.x, camera.position.z);
    if (camera.position.y < h + 2.2) camera.position.y = h + 2.2;
    camera.up.set(0, 1, 0);
    camera.lookAt(camTarget);
  } else {
    const spots = {
      quarterdeck: [[2.2, HULL.tolda - 1.0 + 1.68, -5.3], -0.12],
      maintop: [[0.6, MASTS.main.topY + 1.75, MASTS.main.s - 0.6], 0],
      beakhead: [[0, 9.3, 21.5], Math.PI],
    };
    const [p, yaw0] = spots[mode];
    const w = physics.modelToWorld(p);
    camera.position.set(w[0], w[1], w[2]);
    tmpQ.set(physics.q[0], physics.q[1], physics.q[2], physics.q[3]);
    // Note: Local head orientation: ship frame looks along +z, the camera along -z.
    const head = new THREE.Quaternion().setFromEuler(new THREE.Euler(look.pitch - 0.05, Math.PI + yaw0 + look.yaw, 0, 'YXZ'));
    camera.quaternion.copy(tmpQ).multiply(head);
    // Note: The eye keeps partially level, as a sailor's balance does.
    const levelUp = new THREE.Vector3(0, 1, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd, levelUp);
    const levelQ = new THREE.Quaternion().setFromRotationMatrix(m);
    camera.quaternion.slerp(levelQ, 0.45);
  }
}

let envTimer = 0;
let veilDone = false;
function updateLighting(dt) {
  const sp = solarPosition(SITE, SITE.localSolarHour + time / 3600);
  skyU.uSunDir.value.set(sp.dir.x, sp.dir.y, sp.dir.z);
  skyU.uCloudShift.value.set(-wt.x * 21 * time, -wt.z * 21 * time);
  const tr = sunTransmittance(sp.dir.y, skyU.uTurbidity.value);
  // Note: Cloud shadow at the ship from the same cloud field the sky renders.
  const q = { x: physics.pos[0] + sp.dir.x / Math.max(sp.dir.y, 0.1) * 1700, z: physics.pos[2] + sp.dir.z / Math.max(sp.dir.y, 0.1) * 1700 };
  const cs = 1 - 0.75 * cloudCover(q.x, q.z);
  const sunCol = new THREE.Color(tr[0], tr[1], tr[2]);
  water.uniforms.uSunColor.value.set(tr[0], tr[1], tr[2]).multiplyScalar(5.5);
  water.uniforms.uAmbient.value.set(0.2, 0.27, 0.36);
  sunLight.color.copy(sunCol);
  sunLight.intensity += (3.4 * cs - sunLight.intensity) * Math.min(1, dt * 2);
  const center = new THREE.Vector3(physics.pos[0], physics.pos[1] + 10, physics.pos[2]);
  sunLight.position.copy(center).addScaledVector(new THREE.Vector3(sp.dir.x, sp.dir.y, sp.dir.z), 120);
  sunLight.target.position.copy(center);
  ship.sunUniform.view.value.set(sp.dir.x, sp.dir.y, sp.dir.z).transformDirection(camera.matrixWorldInverse);
  ship.sunUniform.color.value.copy(sunCol).multiplyScalar(sunLight.intensity * 0.6);
  fx.setLighting(sunCol.clone().multiplyScalar(cs * 1.1), new THREE.Color(0.24, 0.29, 0.35), skyU.uSunDir.value);
  drops.setLighting(sunCol.clone().multiplyScalar(cs * 1.1), new THREE.Color(0.24, 0.29, 0.35), skyU.uSunDir.value);
  deckView.setLighting(sunCol.clone().multiplyScalar(cs * 1.1), new THREE.Color(0.24, 0.29, 0.35), skyU.uSunDir.value);
  envTimer -= dt;
  if (envTimer <= 0) { envTimer = 30; refreshEnvironment(); }
}

// Note: JS twin of the GLSL cloud coverage (three octaves), used for the ship's sunlight.
function cloudCover(x, z) {
  let px = (x + skyU.uCloudShift.value.x) / 2600, pz = (z + skyU.uCloudShift.value.y) / 2600;
  let a = 0.5, s = 0;
  for (let i = 0; i < 3; i++) {
    s += a * noise2(px, pz);
    const nx = 0.8 * px + 0.6 * pz, nz = -0.6 * px + 0.8 * pz;
    px = nx * 2.07 + 17.3; pz = nz * 2.07 + 17.3;
    a *= 0.5;
  }
  const c = skyU.uCloudCover.value;
  const t = Math.max(0, Math.min(1, (s - c) / 0.22));
  return t * t * (3 - 2 * t);
}

function frame(dt, render = true) {
  time += dt;
  input.helm = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  wind.update(time, dt);
  sec('ocean cpu', () => ocean.update(time));
  sec('physics', () => physics.step(dt, time, input));
  updateBroadsides(dt);
  checkFounder(dt);
  body.position.set(physics.pos[0], physics.pos[1], physics.pos[2]);
  body.quaternion.set(physics.q[0], physics.q[1], physics.q[2], physics.q[3]);
  const shipState = {
    sails: Object.fromEntries(physics.sails.map((s) => [s.def.id, { fill: s.fill, billow: s.billow, luff: s.luff, brace: s.brace }])),
    apparentLocal: physics.metrics.apparentLocal,
    rudder: physics.rudder,
    portsOpen,
  };
  sec('ship anim', () => ship.update(dt, time, shipState));
  updateCamera(dt);
  camera.updateMatrixWorld();
  sec('lighting', () => updateLighting(dt), true);
  sec('ocean fft', () => gpu.update(time, dt), true);
  // Note: Sheets first: they find the run-up that the footprint then writes into the sea surface.
  sec('hull cpu', () => { runup.update(dt); jets.update(dt); footprint.update(runup.runup); });
  sec('deck water', () => { deck.update(dt, physics, ocean, waves, runup); deckView.update(dt, wind.at(physics.pos[0], 4, physics.pos[2])); }, true);
  {
    // Note: The hull as a moving solid for the whitewater: velocity through the water, heading, stern position.
    const f = physics.forward(), fl = Math.hypot(f[0], f[2]) || 1;
    waves.shipVel[0] = physics.vel[0] - current.x; waves.shipVel[1] = physics.vel[2] - current.z;
    waves.shipFwd[0] = f[0] / fl; waves.shipFwd[1] = f[2] / fl;
    waves.sternS = sStern(HULL.draft) - physics.cog[2];
  }
  sec('hull waves', () => waves.update(dt, physics.pos, current, Math.hypot(physics.vel[0] - current.x, physics.vel[2] - current.z)), true);
  waves.readback(physics.pos);
  sec('particles cpu', () => { fx.hullSpray(physics, dt); fx.spindrift(camera.position, dt); fx.update(dt, time); });
  sec('wake', () => wake.update(dt, current), true);
  // Note: Dense water grid sits between the camera and what it looks at.
  const cx = camera.position.x, cz = camera.position.z;
  const fwd = camera.getWorldDirection(tmpV);
  const ahead = Math.min(120, Math.max(0, camera.position.y * 1.5));
  water.update(cx + fwd.x * ahead * 0.5, cz + fwd.z * ahead * 0.5);
  water.uniforms.uTime.value = time;
  water.uniforms.uGustShift.value.set(wind.shift.x, wind.shift.z);
  water.uniforms.uWakeOrigin.value.copy(wake.origin);
  water.uniforms.uShipPos.value.set(physics.pos[0], physics.pos[1], physics.pos[2]);
  // Note: World to ship model frame (keel baseline), for the exact hull clip of the sea.
  water.uniforms.uShipInv.value.copy(ship.root.matrixWorld).invert();
  {
    // Note: The wind sea's direction of travel seen from the ship, for the shelter in the hull's lee.
    const f = physics.forward(), px = physics.toWorld([1, 0, 0]);
    const ax = px[0] - physics.pos[0], az = px[2] - physics.pos[2];
    const dx = wt.x * ax + wt.z * az, ds = wt.x * f[0] + wt.z * f[2], dl = Math.hypot(dx, ds) || 1;
    water.uniforms.uSeaDirM.value.set(dx / dl, ds / dl);
  }
  sec('drops step', () => drops.update(dt, camera, physics.pos, wind.at(physics.pos[0], 4, physics.pos[2])), true);
  sky.material.uniforms.uOrigin.value.copy(camera.position);
  sky.mesh.position.copy(camera.position);
  const m = physics.metrics;
  audio.setListener(camera);
  audio.update(dt, {
    speed: m.speed, apparent: m.apparent, luff: m.luff, wetRate: m.wetRate, heel: m.heel, rollRate: m.rollRate, pitchRate: m.pitchRate,
    rudderRate: m.rudderRate, heaveRate: physics.vel[1], inflow: physics.flood.inflow, floodMass: physics.flood.mass, sailLoad: physics.sails.reduce((a, s) => a + s.force, 0),
    camPos: camera.position, camHeight: camera.position.y - ocean.height(camera.position.x, camera.position.z),
    camDist: Math.hypot(camera.position.x - physics.pos[0], camera.position.y - physics.pos[1], camera.position.z - physics.pos[2]),
    creakPos: () => { const p = physics.modelToWorld([(Math.random() - 0.5) * 8, 6 + Math.random() * 6, (Math.random() - 0.5) * 26]); return { x: p[0], y: p[1], z: p[2] }; },
    rudderPos: (() => { const p = physics.modelToWorld([0, 6, sStern(6)]); return { x: p[0], y: p[1], z: p[2] }; })(),
    bellPos: (() => { const p = physics.modelToWorld([0, HULL.forecastle + 0.5, HULL.forecastleBack + 0.4]); return { x: p[0], y: p[1], z: p[2] }; })(),
  });
  if (render) {
    // Note: The shadow map is created by a first render; the mirror and the water's shadow sampler both need it.
    if (!sunLight.shadow.map) { water.mesh.visible = false; renderer.render(scene, camera); water.mesh.visible = true; }
    sec('reflection', () => reflection.update(scene, camera, ocean.height(physics.pos[0], physics.pos[2])), true);
    sec('refraction', () => refraction.update(scene, camera), true);
    renderer.getDrawingBufferSize(water.uniforms.uRes.value);
    water.uniforms.uProj.value.copy(camera.projectionMatrix);
    water.uniforms.uSunShadow.value = sunLight.shadow.map.depthTexture;
    water.uniforms.uSunShadowMatrix.value = sunLight.shadow.matrix;
    water.uniforms.uShadowBias.value = sunLight.shadow.bias;
    // Note: The main pass is timed on the CPU as a whole; its GPU time is split per mesh by the hooks below.
    sec('main render', () => renderer.render(scene, camera));
  }
  if (!veilDone) { veilDone = true; const v = document.getElementById('veil'); if (params.has('manual')) v.remove(); else requestAnimationFrame(() => v.classList.add('gone')); }
}

// Note: A ship that founders goes down; after a while the sea fades out and a fresh ship sails on.
let founder = 0;
function checkFounder(dt) {
  const under = physics.pos[1] < ocean.height(physics.pos[0], physics.pos[2]) - 11;
  founder = under ? founder + dt : 0;
  const veil = document.getElementById('veil');
  if (founder > 4 && veil && !veil.dataset.down) {
    veil.dataset.down = '1';
    veil.style.transition = 'opacity 2.5s ease';
    veil.classList.remove('gone');
  }
  if (founder > 7.5) {
    founder = 0;
    physics.reset(physics.pos[0] + 400, physics.pos[2] + 400, physics.metrics.heading);
    physics.setSailLevel(2);
    waves.reset();
    deck.reset();
    portsOpen[0] = portsOpen[1] = 0;
    if (veil) { delete veil.dataset.down; veil.style.transition = 'opacity 3.5s ease'; veil.classList.add('gone'); }
  }
}

if (perf) {
  perf.hook('draw sky', sky.mesh);
  perf.hook('draw water', water.mesh);
  perf.hook('draw drops', drops.mesh);
  perf.hook('draw spray', fx.spray.mesh);
}

let last = performance.now();
function loop(now) {
  const ms = now - last;
  const dt = Math.min(1 / 20, Math.max(1 / 240, ms / 1000));
  last = now;
  // Attention: Resizing clears the canvas, so the scale must change before the frame is drawn, never after.
  if (adaptive.update(ms)) applyScale();
  sec('frame total', () => frame(dt));
  if (perf) perf.endFrame(ms);
  requestAnimationFrame(loop);
}

window.addEventListener('resize', () => {
  applyScale();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

window.__seafarer = {
  frame, renderer, camera, physics, ocean, stats, ship, orbit, look, water, gpu, fx, wake, audio, THREE, scene, waves, footprint, reflection, refraction, sunLight, runup, drops, deck, deckView,
  setCam: (i) => { camMode = i; }, broadside: triggerBroadside, keys, adaptive,
};
if (!params.has('manual')) requestAnimationFrame(loop);
