import { G, RHO_WATER } from './config.js';
import { halfBreadth, sStem, sStern, topY } from './hull.js';

// Note: Where the hull meets the sea, sampled at stations along both sides.
// Note: Water driven against the planking climbs it by the head of its normal speed, push^2 / 2g (the run-up);
// Note: the footprint writes that into the sea surface, and spray cards are rooted at its top.
export const STATIONS = 60;
const S_AFT = -12;
const S_FORE = 19.5;
export const STATION_DS = (S_FORE - S_AFT) / (STATIONS - 1);
// Note: Climb rate of the sea at the side above which it counts as a crest striking, and how much of it turns into push.
const SLAP_MIN = 1.4;
const SLAP_GAIN = 1.2;
// Note: Limits on a strike: the speed it may add, and the height it may add to the run-up.
const SLAP_VMAX = 4.0;
const SLAP_RMAX = 1.2;
// Note: Slamming pressure coefficient and the height of planking a striking crest loads, for the blow on the hull.
const SLAP_CP = 1.5;
const SLAP_HEIGHT = 1.5;

export class HullRunup {
  constructor(physics, ocean, waves) {
    this.physics = physics;
    this.ocean = ocean;
    this.waves = waves;
    this.stationS = Array.from({ length: STATIONS }, (_, j) => S_AFT + (S_FORE - S_AFT) * j / (STATIONS - 1));
    // Note: Per side and station: waterline point, outward normal, run-up height R, hull push speed and the top of the run-up.
    this.runup = [0, 1].map(() => Array.from({ length: STATIONS }, () => ({
      x: 0, z: 0, nx: 0, nz: 0, R: 0, ok: false, push: 0, top: [0, 0, 0], n: [0, 0, 0], tan: [0, 0, 0], water: [0, 0, 0], hullV: [0, 0, 0],
      // Note: Ship-frame copies (model coordinates), so spray rooted here can follow the hull between samples.
      topL: [0, 0, 0], nL: [0, 0, 0], jetL: [0, 1, 0], jet: 0,
      // Note: Run-up head the planking cannot hold below the rail; this much comes over onto the deck.
      over: 0,
      // Note: The part of the run-up thrown up by a crest striking the side, which falls back as a wave.
      slap: 0,
      // Note: Speed the strike adds to the push, in m/s.
      slapV: 0,
    })));
    // Note: Optional source of the sea's climb rate at the side (DeckWater.riseAt), which adds crests of the wind sea.
    this.sea = null;
    // Note: Overall strength of strikes; 0 switches them off, 1 is the default (?slap=<n> in the address).
    this.slapScale = 1;
    this.clock = 0;
    this._w = {};
    this._a = new Float64Array(3);
    this._b = new Float64Array(3);
    this._r = new Float64Array(3);
    this._v = new Float64Array(3);
    this._f = new Float64Array(3);
  }

  update(dt) {
    // Note: 30 Hz is enough for the run-up, which is also smoothed.
    this.clock += dt;
    if (this.clock < 1 / 30) return false;
    this.clock = 0;
    for (let side = 0; side < 2; side++) for (let j = 0; j < STATIONS; j++) this.station(side, j);
    // Note: A striking crest also shoves the ship: stagnation pressure of the strike speed on the loaded planking,
    // Note: against the outward normal, as an impulse over this update's interval.
    const p = this.physics;
    if (p.applyImpulse) for (const st of this.runup) for (const ru of st) {
      if (!ru.ok || ru.slapV < 0.5) continue;
      const v = Math.min(6, ru.slapV);
      const J = 0.5 * RHO_WATER * SLAP_CP * v * v * STATION_DS * SLAP_HEIGHT / 30;
      p.applyImpulse([-ru.n[0] * J, -ru.n[1] * J, -ru.n[2] * J], ru.top);
    }
    return true;
  }

  station(side, j) {
    const ru = this.runup[side][j];
    ru.ok = false;
    ru.push = 0;
    ru.over *= 0.5;
    ru.slap *= 0.5;
    ru.slapV = 0;
    const p = this.physics, s = this.stationS[j], sg = side === 0 ? 1 : -1;
    const up = p.toWorld([0, 1, 0], this._r);
    const upY = up[1] - p.pos[1];
    if (upY < 0.2) return;
    let y = 4.5, P = null, w = this._w, h = 0;
    for (let it = 0; it < 4; it++) {
      if (s > sStem(Math.max(0, y)) || s < sStern(Math.max(0, y))) return;
      P = p.modelToWorld([sg * halfBreadth(s, Math.max(0, y)), y, s], this._a);
      this.ocean.sample(P[0], P[2], w);
      // Note: The visible surface at the hull includes the ship's own bow wave from the simulation.
      h = w.h + this.waves.heightAt(P[0], P[2]);
      y += (h - P[1]) / upY;
    }
    // Note: In a plunge the sea climbs the flare above the deck; up to the rail the planking still splits it,
    // Note: and with the rail under the contact holds at the rail top until the bow is deep under.
    if (y > topY(s) + 1.5) return;
    y = Math.min(y, topY(s) - 0.05);
    if (y < 0.3 || s > sStem(y) - 0.2 || s < sStern(y) + 0.2) return;
    P = p.modelToWorld([sg * halfBreadth(s, y), y, s], this._a);
    const e = 0.05;
    const hy = (halfBreadth(s, y + e) - halfBreadth(s, y - e)) / (2 * e);
    const hs = (halfBreadth(s + e, y) - halfBreadth(s - e, y)) / (2 * e);
    const nl = Math.hypot(1, hy, hs);
    const n = p.toWorld([sg / nl, -hy / nl, -hs / nl], this._b);
    n[0] -= p.pos[0]; n[1] -= p.pos[1]; n[2] -= p.pos[2];
    const r = this._r;
    r[0] = P[0] - p.pos[0]; r[1] = P[1] - p.pos[1]; r[2] = P[2] - p.pos[2];
    const vh = p.pointVelocity(r, this._v);
    let push = (vh[0] - w.vx) * n[0] + (vh[1] - w.vy) * n[1] + (vh[2] - w.vz) * n[2];
    const room = Math.max(0, topY(s) - 0.05 - y);
    const R0 = Math.min(2.5, Math.max(0, push) ** 2 / (2 * G), room);
    // Note: A crest striking the side: the sea climbs the planking faster than the swell alone drives it, and that
    // Note: excess speed joins the push, so pile-up, sheet, spray and water over the rail all follow from it.
    const rise = this.sea ? this.sea.riseAt(side, s) : 0;
    if (rise > SLAP_MIN && this.slapScale > 0) { ru.slapV = Math.min(SLAP_VMAX, SLAP_GAIN * this.slapScale * (rise - SLAP_MIN)); push = Math.hypot(Math.max(0, push), ru.slapV); }
    // Note: A section plunging in squeezes out a jet, which joins the push like a striking crest does.
    let jet = 0;
    for (const sl of p.slams) if (sl.side === sg) jet = Math.max(jet, sl.jet * Math.max(0, 1 - Math.abs(sl.s - s) / 1.5));
    if (jet > 0) push = Math.hypot(Math.max(0, push), jet);
    const hn = Math.hypot(n[0], n[2]) || 1;
    const Rt = Math.min(2.5, R0 + SLAP_RMAX, Math.max(0, push) ** 2 / (2 * G), Math.max(0, topY(s) - 0.05 - y));
    ru.over += 0.5 * Math.max(0, Math.min(4, Math.max(0, push) ** 2 / (2 * G)) - Math.max(0, topY(s) - 0.05 - y));
    ru.slap += 0.5 * Math.max(0, Rt - R0);
    // Note: Smoothed, as the run-up must not flicker between samples.
    ru.R += (Rt - ru.R) * 0.5;
    ru.x = P[0]; ru.z = P[2]; ru.nx = n[0] / hn; ru.nz = n[2] / hn; ru.ok = true;
    ru.push = push;
    const yr = y + ru.R / upY;
    const Pr = p.modelToWorld([sg * halfBreadth(s, yr), yr, s], this._a);
    ru.top[0] = Pr[0] + n[0] * 0.03; ru.top[1] = Pr[1]; ru.top[2] = Pr[2] + n[2] * 0.03;
    ru.n[0] = n[0]; ru.n[1] = n[1]; ru.n[2] = n[2];
    const f = p.forward(this._f);
    const fl = Math.hypot(f[0], f[2]) || 1;
    ru.tan[0] = f[0] / fl; ru.tan[1] = 0; ru.tan[2] = f[2] / fl;
    ru.water[0] = w.vx; ru.water[1] = w.vy; ru.water[2] = w.vz;
    ru.hullV[0] = vh[0]; ru.hullV[1] = vh[1]; ru.hullV[2] = vh[2];
    const nLx = sg / nl, nLy = -hy / nl, nLz = -hs / nl;
    ru.topL[0] = sg * halfBreadth(s, yr) + nLx * 0.03; ru.topL[1] = yr + nLy * 0.03; ru.topL[2] = s + nLz * 0.03;
    ru.nL[0] = nLx; ru.nL[1] = nLy; ru.nL[2] = nLz;
    // Note: The jet, in the hull's frame: the oncoming water keeps its speed (Bernoulli), less what the climb used,
    // Note: and is turned along the planking: up the flare, peeling outward, still streaming aft.
    const rx = w.vx - vh[0], ry = w.vy - vh[1], rz = w.vz - vh[2];
    const q = p.q, ix = -q[0], iy = -q[1], iz = -q[2], iw = q[3];
    const tx = 2 * (iy * rz - iz * ry), ty = 2 * (iz * rx - ix * rz), tz = 2 * (ix * ry - iy * rx);
    let lx = rx + iw * tx + (iy * tz - iz * ty), ly = ry + iw * ty + (iz * tx - ix * tz), lz = rz + iw * tz + (ix * ty - iy * tx);
    const v0 = Math.max(Math.hypot(lx, ly, lz), 1.8 * Math.max(0, push));
    ru.jet = Math.sqrt(Math.max(0, v0 * v0 - 2 * G * ru.R));
    const rn = lx * nLx + ly * nLy + lz * nLz;
    lx -= rn * nLx; ly -= rn * nLy; lz -= rn * nLz;
    const ll = Math.hypot(lx, ly, lz) || 1;
    // Note: Lift grows with how hard the hull drives in relative to the flow along it.
    const lift = 0.9 + Math.max(0, push) / Math.max(0.5, ll);
    const dx = lx / ll + nLx * 0.45, dy = ly / ll + lift + nLy * 0.45, dz = lz / ll + nLz * 0.45;
    const dl = Math.hypot(dx, dy, dz);
    ru.jetL[0] = dx / dl; ru.jetL[1] = dy / dl; ru.jetL[2] = dz / dl;
  }
}
