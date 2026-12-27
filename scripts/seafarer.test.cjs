const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const js = (f) => import(path.join(__dirname, '../public/seafarer/js', f));

test('sea state reproduces the chosen significant wave height', async () => {
  const { spectrumStats } = await js('spectrum.js');
  const s = spectrumStats();
  assert.ok(s.hs > 5.5 && s.hs < 6.5, `Hs ${s.hs}`);
  assert.ok(Math.abs(s.windSea.tp - 10.06) < 0.1);
});

test('short waves carry most of the Cox and Munk slope variance', async () => {
  const { spectrumStats } = await js('spectrum.js');
  const s = spectrumStats();
  const resolved = s.slopeX + s.slopeZ, total = resolved + s.unresolvedX + s.unresolvedZ;
  assert.ok(resolved > 0.6 * total && resolved < total, `resolved ${resolved} of ${total}`);
  // Note: The ripple cascade must not be emptied by current blocking.
  assert.ok(s.per[3].slopeX + s.per[3].slopeZ > 0.01, `ripples ${s.per[3].slopeX + s.per[3].slopeZ}`);
});

test('CPU ocean FFT matches a direct Fourier sum', async () => {
  const { OceanCPU } = await js('oceanCPU.js');
  const o = new OceanCPU();
  const t = 77.7;
  o.update(t);
  const i = 23, j = 91, x = i * o.dx, z = j * o.dx;
  let eta = 0;
  for (const md of o.modes) {
    const p1 = md.omega * t, p2 = md.omegaM * t;
    const hr = md.h0re * Math.cos(p1) + md.h0im * Math.sin(p1) + md.hmre * Math.cos(p2) - md.hmim * Math.sin(p2);
    const hi = md.h0im * Math.cos(p1) - md.h0re * Math.sin(p1) + md.hmim * Math.cos(p2) + md.hmre * Math.sin(p2);
    const a = md.kx * x + md.kz * z;
    eta += hr * Math.cos(a) - hi * Math.sin(a);
  }
  assert.ok(Math.abs(eta - o.eta[j * o.N + i]) < 1e-4);
});

test('CPU ocean flags about 1.5 percent of crests as breaking', async () => {
  const { OceanCPU } = await js('oceanCPU.js');
  const o = new OceanCPU();
  o.update(10);
  o.update(400);
  const frac = o.jac.filter((j) => j < o.breakJ).length / o.jac.length;
  assert.ok(o.breakJ > 0.5 && o.breakJ < 1, `threshold ${o.breakJ}`);
  assert.ok(frac > 0.005 && frac < 0.04, `breaking fraction ${frac}`);
});

test('galleon floats upright at its design waterline in calm water', async () => {
  const { OceanCPU } = await js('oceanCPU.js');
  const { Wind } = await js('wind.js');
  const { ShipPhysics } = await js('physics.js');
  const ocean = new OceanCPU();
  ocean.update = () => {};
  ocean.sample = (x, z, o = {}) => Object.assign(o, { h: 0, vx: 0, vy: 0, vz: 0 });
  ocean.height = () => 0;
  const wind = new Wind();
  wind.at = () => ({ x: 0, y: 0, z: 0 });
  const ship = new ShipPhysics(ocean, wind);
  ship.reset(0, 0, 90);
  const y0 = ship.pos[1];
  for (let k = 0; k < 600; k++) ship.step(1 / 60, k / 60, { helm: 0 });
  assert.ok(Math.abs(ship.pos[1] - y0) < 0.05, `heave drift ${ship.pos[1] - y0}`);
  assert.ok(Math.abs(ship.metrics.heel) < 0.01);
  assert.ok(ship.mass > 9e5 && ship.mass < 1.05e6);
});

test('hull footprint displaces the ship volume and floodwater cancels it', async () => {
  const { OceanCPU } = await js('oceanCPU.js');
  const { Wind } = await js('wind.js');
  const { ShipPhysics } = await js('physics.js');
  const { HullFootprint } = await js('footprint.js');
  const ocean = new OceanCPU();
  ocean.sample = (x, z, o = {}) => Object.assign(o, { h: 0, vx: 0, vy: 0, vz: 0 });
  ocean.height = () => 0;
  const ship = new ShipPhysics(ocean, new Wind());
  ship.reset(3.3, -7.1, 70);
  ship.sampleWater();
  const fp = new HullFootprint(ship).update();
  assert.ok(Math.abs(fp.volume() / ship.hydro.V - 1) < 0.03, `volume ${fp.volume()} vs ${ship.hydro.V}`);
  // Note: Window edges stay dry, and the dry interior is hidden below the hull bottom.
  const n = fp.n;
  for (let i = 0; i < n; i++) for (const k of [i, (n - 1) * n + i, i * n, i * n + n - 1]) assert.equal(fp.data[4 * k], 0);
  assert.ok(Math.max(...fp.data.filter((_, k) => k % 4 === 1)) > 4);
  ship.flood.mass = 0.5 * ship.mass;
  fp.update();
  assert.ok(Math.abs(fp.volume() / ship.hydro.V - 0.5) < 0.03, `flooded volume ${fp.volume()}`);
});


test('adaptive resolution backs off when frames miss 60 fps and recovers with headroom', async () => {
  const { AdaptiveResolution } = await js('adaptive.js');
  const a = new AdaptiveResolution();
  // Note: A sustained 30 ms frame drops the scale toward the square root of the overshoot.
  let changes = 0;
  for (let i = 0; i < 200; i++) if (a.update(30)) changes++;
  assert.ok(changes >= 1 && a.scale < 0.85 && a.scale >= a.min, `scale ${a.scale} after ${changes} changes`);
  const low = a.scale;
  // Note: A hitch and a hidden tab are ignored.
  a.update(600);
  assert.equal(a.scale, low);
  // Note: Back at 60 fps the scale creeps up to full over some seconds.
  for (let i = 0; i < 60 * 90; i++) a.update(1000 / 60);
  assert.equal(a.scale, 1);
  const fixed = new AdaptiveResolution({ fixed: true, scale: 0.5 });
  for (let i = 0; i < 300; i++) fixed.update(40);
  assert.equal(fixed.scale, 0.5);
});

test('deck water keeps its volume, pools on the low side, calms down and drains by its openings', async () => {
  const { DeckWater, DECK } = await js('deckwater.js');
  const calm = new Float32Array(2 * DECK.stN).fill(-10);
  const closed = new DeckWater({ scupper: 0 });
  closed.fill(0.4);
  const v0 = closed.volume();
  for (let i = 0; i < 600; i++) closed.step(1 / 120, [0, -9.81, 0], calm);
  assert.ok(Math.abs(closed.volume() - v0) < 1e-3 * v0, `volume ${v0} -> ${closed.volume()}`);
  // Note: Ten degrees of heel toward -x: the layer gathers there without topping the rail.
  const a = 10 * Math.PI / 180;
  closed.reset(); closed.fill(0.1);
  for (let i = 0; i < 2400; i++) closed.step(1 / 120, [-9.81 * Math.sin(a), -9.81 * Math.cos(a), 0], calm);
  closed.finish(1 / 60);
  assert.ok(closed.cm.x < -2, `centroid x ${closed.cm.x}`);
  assert.ok(!closed.h.some(Number.isNaN) && Math.min(...closed.h) >= 0);
  // Note: A sea standing over the port rail comes aboard, and the deck clears itself afterwards.
  const open = new DeckWater();
  const sea = calm.slice();
  for (let k = 14; k < 26; k++) sea[k] = 0.8;
  for (let i = 0; i < 360; i++) open.step(1 / 120, [0, -9.81, 0], sea);
  const aboard = open.volume();
  assert.ok(aboard > 10, `aboard ${aboard}`);
  for (let i = 0; i < 180 * 120; i++) open.step(1 / 120, [0, -9.81, 0], calm);
  assert.ok(open.volume() < 0.1 * aboard, `left ${open.volume()} of ${aboard}`);
  // Note: Sloshing set off by a heel dies within a few swings instead of ringing on.
  const slosh = new DeckWater({ scupper: 0 });
  slosh.fill(0.3);
  const energy = () => slosh.qx.reduce((e, q) => e + q * q, 0) + slosh.qs.reduce((e, q) => e + q * q, 0);
  for (let i = 0; i < 360; i++) slosh.step(1 / 120, [-9.81 * Math.sin(0.14), -9.81 * Math.cos(0.14), 0], calm);
  const e0 = energy();
  for (let i = 0; i < 12 * 120; i++) slosh.step(1 / 120, [0, -9.81, 0], calm);
  assert.ok(energy() < 0.1 * e0, `slosh energy ${energy() / e0}`);
  assert.ok(Math.abs(open.boarded - open.shed - open.volume()) < 1e-3 * aboard);
});

// Note: The galleon in a prescribed sea without wind or sails, for free decay and regular-wave response.
async function galleonIn(sea) {
  const { OceanCPU } = await js('oceanCPU.js');
  const { Wind } = await js('wind.js');
  const { ShipPhysics } = await js('physics.js');
  const ocean = new OceanCPU();
  let t = 0;
  ocean.sample = (x, z, o = {}) => Object.assign(o, sea(x, z, t));
  ocean.height = (x, z) => sea(x, z, t).h;
  const wind = new Wind();
  wind.at = () => ({ x: 0, y: 0, z: 0 });
  const ship = new ShipPhysics(ocean, wind);
  ship.reset(0, 0, 0);
  ship.setSailLevel(0);
  for (const s of ship.sails) s.fill = 0;
  return { ship, step: (dt) => { t += dt; ship.step(dt, t, { helm: 0 }); } };
}
const still = () => ({ h: 0, vx: 0, vy: 0, vz: 0, ay: 0 });

function decay(series) {
  const peaks = [];
  for (let i = 1; i < series.length - 1; i++) if (series[i] > 0 && series[i] > series[i - 1] && series[i] >= series[i + 1]) peaks.push(i);
  const d = Math.log(series[peaks[0]] / series[peaks[1]]);
  return { period: (peaks[1] - peaks[0]) / 60, zeta: d / Math.hypot(2 * Math.PI, d) };
}

test('heave and pitch die out within a few swings, as wave-making damps a real hull', async () => {
  for (const mode of ['heave', 'pitch']) {
    const { ship, step } = await galleonIn(still);
    ship.vel.fill(0);
    for (let i = 0; i < 900; i++) step(1 / 60);
    ship.vel.fill(0); ship.omega.fill(0);
    const read = () => (mode === 'heave' ? ship.pos[1] : ship.metrics.pitch);
    const rest = read();
    if (mode === 'heave') ship.pos[1] += 1; else ship.omega[0] = ship.forward()[2] > 0 ? -0.1 : 0.1;
    const s = [];
    for (let i = 0; i < 1500; i++) { step(1 / 60); s.push(read() - rest); }
    const { period, zeta } = decay(s);
    assert.ok(zeta > 0.12 && zeta < 0.35, `${mode} damping ratio ${zeta}`);
    assert.ok(period > 3.5 && period < 6.5, `${mode} period ${period}`);
  }
});

test('the ship follows long waves and does not resonate wildly in head seas', async () => {
  const response = async (lambda) => {
    const k = 2 * Math.PI / lambda, w = Math.sqrt(9.81 * k), a = 0.01 * lambda;
    const { ship, step } = await galleonIn((x, z, t) => {
      const p = k * z - w * t;
      return { h: a * Math.cos(p), vx: 0, vy: a * w * Math.sin(p), vz: a * w * Math.cos(p), ay: -a * w * w * Math.cos(p) };
    });
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 2400; i++) {
      const f = ship.forward(), u = ship.vel[0] * f[0] + ship.vel[2] * f[2];
      for (const c of [0, 2]) ship.vel[c] += (3 - u) * f[c] * 0.05;
      step(1 / 60);
      if (i > 1200) { lo = Math.min(lo, ship.pos[1]); hi = Math.max(hi, ship.pos[1]); }
    }
    return (hi - lo) / 2 / a;
  };
  const long = await response(300), mid = await response(90);
  assert.ok(long > 0.9 && long < 1.1, `300 m heave ratio ${long}`);
  assert.ok(mid > 0.4 && mid < 1.6, `90 m heave ratio ${mid}`);
});

test('a bow plunging into the sea is stopped by a slam that also checks the ship', async () => {
  const plunge = async (pitchRate) => {
    const { ship, step } = await galleonIn(still);
    ship.q = [0, 1, 0, 0];
    const c = Math.cos(0.09), sn = Math.sin(0.09);
    // Note: Bow raised about 10 degrees, then released into the water with a downward swing.
    ship.q = [0, c, -sn, 0];
    if (ship.forward()[1] < 0) ship.q = [0, c, sn, 0];
    ship.omega[0] = ship.forward()[2] > 0 ? pitchRate : -pitchRate;
    let peak = 0;
    for (let i = 0; i < 180; i++) { step(1 / 60); peak = Math.max(peak, ship.metrics.slamForce || 0); }
    return peak / (ship.mass * 9.81);
  };
  const hard = await plunge(0.35), soft = await plunge(0);
  assert.ok(hard > 0.03 && hard < 1.5, `slam ${hard} of the weight`);
  assert.ok(hard > 1.5 * soft, `hard ${hard} vs soft ${soft}`);
});

test('under way the hull drags a tapering wake, at rest it does not', async () => {
  const { HullFootprint } = await js('footprint.js');
  const { ship, step } = await galleonIn(still);
  step(1 / 60);
  const foot = new HullFootprint(ship);
  const f = ship.forward();
  const headAt = (s) => {
    const i = Math.floor((ship.pos[0] + f[0] * s) / foot.dx) - foot.i0, j = Math.floor((ship.pos[2] + f[2] * s) / foot.dx) - foot.j0;
    return foot.data[4 * (j * foot.n + i)];
  };
  ship.metrics.speed = 0;
  foot.update();
  const rest = foot.volume();
  assert.equal(headAt(-22), 0);
  ship.metrics.speed = 5;
  foot.update();
  const tail = [-18, -20, -22, -24].map(headAt);
  for (let i = 1; i < tail.length; i++) assert.ok(tail[i] > 0 && tail[i] < tail[i - 1], `wake ${tail}`);
  assert.ok(foot.volume() < 1.5 * rest, `volume ${foot.volume()} vs ${rest}`);
});
