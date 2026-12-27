import { G, RHO_WATER, RHO_AIR, NU_WATER } from './config.js';
import { HULL, LOWER_PORTS, sStern, sStem, halfBreadth, mainDeckY } from './hull.js';
import { MASTS, SAILS, sailArea, spritYardPos } from './rig.js';

// Note: Minimal vector helpers on plain arrays to keep the inner loops allocation-free.
const v3 = (x = 0, y = 0, z = 0) => new Float64Array([x, y, z]);
function qRotate(q, v, out) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  out[0] = v[0] + w * tx + (y * tz - z * ty);
  out[1] = v[1] + w * ty + (z * tx - x * tz);
  out[2] = v[2] + w * tz + (x * ty - y * tx);
  return out;
}
function qRotateInv(q, v, out) { return qRotate([-q[0], -q[1], -q[2], q[3]], v, out); }
const cross = (a, b, o) => { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Note: Share of the surface motion the water still has around the bottom of the hull, for the waves that move the ship.
const DEPTH_FADE = 0.88;
// Note: The same for the 12-48 m waves, whose motion dies away as e^(-kz) with this energy-weighted wavenumber.
const SHORT_K = 0.21;
const SHORT_FADE = Math.exp(-SHORT_K * 3.5);
// Note: Stations at which the hull's entry into the water is followed for slamming.
const SLAM_DS = 1.25;
const SLAM_S = Array.from({ length: 27 }, (_, i) => -14 + SLAM_DS * i);

// Note: Wave-making damping per square metre of waterplane from Yamamoto's section formula, amplitude ratio
// Note: 2 sin(w^2 B / 2g) e^(-w^2 T / g), taken at the hull's own heave frequency w.
function radiationDamping(w, B, T) {
  const ratio = 2 * Math.sin(w * w * B / (2 * G)) * Math.exp(-w * w * T / G);
  return RHO_WATER * G * G * ratio * ratio / (w * w * w) / B;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Note: Residuary resistance coefficient of a full-bodied hull versus Froude number.
const CR_TABLE = [[0, 0.0002], [0.1, 0.0003], [0.15, 0.0006], [0.2, 0.0015], [0.25, 0.0035], [0.3, 0.007], [0.35, 0.014], [0.4, 0.025], [0.45, 0.035], [0.6, 0.045]];
function residuary(fn) {
  for (let i = 1; i < CR_TABLE.length; i++) {
    if (fn <= CR_TABLE[i][0]) {
      const [a, ca] = CR_TABLE[i - 1], [b, cb] = CR_TABLE[i];
      return ca + (cb - ca) * (fn - a) / (b - a);
    }
  }
  return 0.045;
}

// Note: Closed low-poly hull up to the main deck, in model coordinates, used for pressure integration.
function buildPhysicsHull() {
  const nu = 24, nv = 9;
  const verts = [], tris = [];
  const grid = { 1: [], [-1]: [] };
  for (const side of [1, -1]) {
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = i / nu, v = j / nv;
        let s = -15 + 34 * u, y = 0;
        for (let k = 0; k < 3; k++) {
          const top = mainDeckY(s);
          y = -HULL.keelDepth + (top + HULL.keelDepth) * v;
          const yy = Math.max(0, y);
          const a = sStern(yy), b = sStem(yy);
          s = a + (b - a) * u;
        }
        const yy = Math.max(0, y);
        let x = halfBreadth(s, yy);
        if (y < 0 || i === nu) x = j === 0 ? 0 : Math.min(x, 0.2);
        if (i === nu) x = 0;
        grid[side].push(verts.length);
        verts.push([side * x, y, s]);
      }
    }
  }
  const at = (side, i, j) => grid[side][j * (nu + 1) + i];
  for (const side of [1, -1]) {
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = at(side, i, j), b = at(side, i + 1, j), c = at(side, i, j + 1), d = at(side, i + 1, j + 1);
      if (side > 0) tris.push([a, c, b], [b, c, d]); else tris.push([a, b, c], [b, d, c]);
    }
  }
  // Note: Transom (aft face) and deck (top) close the volume.
  for (let j = 0; j < nv; j++) {
    const a = at(1, 0, j), b = at(-1, 0, j), c = at(1, 0, j + 1), d = at(-1, 0, j + 1);
    tris.push([a, b, c], [b, d, c]);
  }
  for (let i = 0; i < nu; i++) {
    const a = at(1, i, nv), b = at(1, i + 1, nv), c = at(-1, i, nv), d = at(-1, i + 1, nv);
    tris.push([a, c, b], [b, c, d]);
  }
  // Note: Orient every triangle outward relative to the hull centreline.
  for (const t of tris) {
    const [p0, p1, p2] = t.map((k) => verts[k]);
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const c = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
    const out = [c[0], c[1] - 3.5, c[2] - 1.0];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) { const tmp = t[1]; t[1] = t[2]; t[2] = tmp; }
  }
  return { verts, tris };
}

// Note: Hydrostatic integration in calm water at a given waterline height (model frame).
function calmHydrostatics(verts, tris, wl) {
  let V = 0, cx = 0, cy = 0, cz = 0;
  for (const t of tris) {
    const p = t.map((k) => verts[k]);
    // Note: Divergence theorem on the submerged part, clipped by subdividing finely.
    const n = 6;
    for (let a = 0; a < n; a++) for (let b = 0; b < n - a; b++) {
      const sub = [[a, b], [a + 1, b], [a, b + 1]];
      const subs = [sub];
      if (a + b < n - 1) subs.push([[a + 1, b], [a + 1, b + 1], [a, b + 1]]);
      for (const sb of subs) {
        const q = sb.map(([i, j]) => {
          const w0 = 1 - (i + j) / n, w1 = i / n, w2 = j / n;
          return [0, 1, 2].map((k) => p[0][k] * w0 + p[1][k] * w1 + p[2][k] * w2);
        });
        const c = [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k]) / 3);
        if (c[1] > wl) continue;
        const e1 = [0, 1, 2].map((k) => q[1][k] - q[0][k]), e2 = [0, 1, 2].map((k) => q[2][k] - q[0][k]);
        const nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const depth = wl - c[1];
        // Note: Pressure force -p n dA; buoyancy is its vertical component.
        const fy = -depth * nn[1] / 2;
        V += fy;
        cx += fy * c[0]; cz += fy * c[2];
        cy += -(depth * depth / 2) * nn[1] / 2;
      }
    }
  }
  return { V, x: cx / V, y: wl - cy / V, z: cz / V };
}

export class ShipPhysics {
  constructor(ocean, wind) {
    this.ocean = ocean;
    this.wind = wind;
    const { verts, tris } = buildPhysicsHull();
    // Note: Design waterline, displacement, centre of buoyancy and metacentric height.
    const wl = HULL.draft;
    const hs = calmHydrostatics(verts, tris, wl);
    let Iwp = 0, Awp = 0, Ilp = 0;
    for (let s = -18; s < 21; s += 0.05) if (s > sStern(wl) && s < sStem(wl)) { const b = 2 * halfBreadth(s, wl); Iwp += b * b * b / 12 * 0.05; Awp += b * 0.05; Ilp += b * (s - hs.z) ** 2 * 0.05; }
    const BM = Iwp / hs.V;
    this.GM = 1.05;
    const KG = hs.y + BM - this.GM;
    this.mass = hs.V * RHO_WATER;
    this.cog = [0, KG, hs.z];
    this.Lwl = sStem(wl) - sStern(wl);
    this.hydro = { V: hs.V, KB: hs.y, BM, KG, LCB: hs.z, Awp };
    const m = this.mass, B = HULL.beam, L = 40;
    // Note: Radii of gyration typical of a heavily rigged sailing ship; added mass from strip-theory magnitudes.
    // Note: In pitch the length that counts is the hull's own, as the beakhead and stern gallery weigh little.
    this.inertia = [m * (0.26 * (this.Lwl + 2)) ** 2, m * (0.27 * L) ** 2, m * (0.41 * B) ** 2];
    this.addedMass = [0.55 * m, 0.95 * m, 0.06 * m];
    // Note: Heave added mass per square metre of waterplane; spread along the waterline it also resists pitching.
    this.addedPerArea = this.addedMass[1] / Awp;
    this.addedInertia = [this.addedPerArea * Ilp, 0.6 * this.inertia[1], 0.22 * this.inertia[2]];
    const wHeave = Math.sqrt(RHO_WATER * G * Awp / (m + this.addedMass[1]));
    this.cRad = radiationDamping(wHeave, B, HULL.draft);
    this.slamA = new Float64Array(2 * SLAM_S.length).fill(-1);
    this.slams = [];
    this.verts = verts.map((p) => v3(p[0] - this.cog[0], p[1] - this.cog[1], p[2] - this.cog[2]));
    this.tris = tris;
    this.nV = verts.length;
    this.wv = verts.map(() => v3());
    this.waterH = new Float64Array(this.nV);
    // Note: The long waves' share of the height, which drives the hull's own waves (see footprint.js).
    this.waterHLong = new Float64Array(this.nV);
    this.waterVel = verts.map(() => v3());
    // Note: Pressure head the short waves lose between the surface and each hull vertex.
    this.shortLoss = new Float64Array(this.nV);
    // Note: Water's vertical acceleration: at a fixed point, and as met by the moving hull.
    this.waterAy = new Float64Array(this.nV);
    this.metAy = new Float64Array(this.nV);
    this.prevVy = null;
    this.pos = v3(0, 0, 0);
    this.q = [0, 0, 0, 1];
    this.vel = v3();
    this.omega = v3();
    this.rudder = 0;
    this.rudderTarget = 0;
    this.sailLevel = 2;
    this.sails = SAILS.map((def) => ({ def, area: sailArea(def), fill: def.level <= 2 ? 1 : 0, brace: 0, billow: 0, luff: 0, force: 0, alpha: 0 }));
    this.metrics = { speed: 0, heel: 0, pitch: 0, slamForce: 0, wetArea: 0, wetRate: 0, luff: 0, apparent: 0, apparentLocal: { x: 0, y: 0, z: 0 }, rollRate: 0, yawRate: 0, rudderRate: 0, bowImmersion: 0, sternImmersion: 0, waterline: [] };
    this.impulses = [];
    // Note: Floodwater taken in through open lower gunports, collecting in the hold with a free surface.
    this.ports = [];
    for (const side of [1, -1]) for (const ps of LOWER_PORTS.s) {
      const sill = LOWER_PORTS.y - LOWER_PORTS.size / 2;
      this.ports.push({ side, local: [side * (halfBreadth(ps, sill) + 0.05), sill, ps] });
    }
    this.portOpen = [0, 0];
    this.flood = { mass: 0, x: 0, z: this.cog[2], inflow: 0, pumped: 0 };
    // Note: Water lying on the decks (model frame), set by the deck water simulation; its weight acts on the ship.
    this.deckWater = { mass: 0, x: 0, y: 0, z: 0 };
    this.holdArea = 200;
    this.pumpRate = 0.03;
    this._t = { a: v3(), b: v3(), c: v3(), d: v3(), e: v3(), f: v3(), r: v3() };
  }

  // Note: Place the ship floating upright on a given heading (compass degrees).
  reset(x, z, headingDeg) {
    const h = this.ocean.height(x, z);
    this.pos[0] = x; this.pos[2] = z;
    this.pos[1] = h + (this.cog[1] - HULL.draft);
    const a = Math.PI - headingDeg * Math.PI / 180;
    this.q = [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
    this.omega.fill(0);
    this.prevVy = null;
    this.slamA.fill(-1);
    this.slams = [];
    this.rudder = this.rudderTarget = 0;
    if (this.flood) Object.assign(this.flood, { mass: 0, x: 0, z: this.cog[2], inflow: 0 });
    const f = this.forward();
    const v0 = 3.2;
    this.vel[0] = f[0] * v0; this.vel[1] = 0; this.vel[2] = f[2] * v0;
  }

  forward(out = v3()) { return qRotate(this.q, [0, 0, 1], out); }
  toWorld(local, out = v3()) { qRotate(this.q, local, out); out[0] += this.pos[0]; out[1] += this.pos[1]; out[2] += this.pos[2]; return out; }
  // Note: Model-frame (keel baseline) point to world.
  modelToWorld(p, out = v3()) { return this.toWorld([p[0] - this.cog[0], p[1] - this.cog[1], p[2] - this.cog[2]], out); }

  pointVelocity(r, out) {
    cross(this.omega, r, out);
    out[0] += this.vel[0]; out[1] += this.vel[1]; out[2] += this.vel[2];
    return out;
  }

  sampleWater(dt = 0) {
    const s = { ay: 0 };
    const prev = this.prevVy, next = prev || (this.prevVy = new Float64Array(this.nV));
    for (let i = 0; i < this.nV; i++) {
      const w = this.toWorld(this.verts[i], this.wv[i]);
      this.ocean.sample(w[0], w[2], s);
      const hs = s.hs || 0, vsx = s.vsx || 0, vsy = s.vsy || 0, vsz = s.vsz || 0;
      this.waterH[i] = s.h;
      this.waterHLong[i] = s.h - hs;
      // Note: Short waves press and move the water less with depth; here depth is measured from the actual surface.
      const lost = 1 - Math.exp(-SHORT_K * Math.max(0, s.h - w[1]));
      this.shortLoss[i] = hs * lost;
      const wv = this.waterVel[i];
      wv[0] = s.vx - vsx * lost; wv[1] = s.vy - vsy * lost; wv[2] = s.vz - vsz * lost;
      const vEff = DEPTH_FADE * (s.vy - vsy) + SHORT_FADE * vsy;
      this.waterAy[i] = Math.max(-0.5 * G, Math.min(0.5 * G, s.ay || 0)) * DEPTH_FADE;
      this.metAy[i] = prev && dt > 0 ? Math.max(-0.6 * G, Math.min(0.6 * G, (vEff - prev[i]) / dt)) : 0;
      next[i] = vEff;
    }
  }

  setSailLevel(level) {
    this.sailLevel = Math.max(0, Math.min(4, level));
  }

  step(dt, time, input) {
    const sub = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / sub;
    // Note: Whipstaff limits the helm to about 20 degrees; the rudder follows at a crew-limited rate.
    const maxR = 0.36;
    if (input.helm !== 0) this.rudderTarget = Math.max(-maxR, Math.min(maxR, this.rudderTarget + input.helm * 0.16 * dt));
    else this.rudderTarget -= Math.sign(this.rudderTarget) * Math.min(Math.abs(this.rudderTarget), 0.09 * dt);
    const prevR = this.rudder;
    this.rudder += Math.max(-0.2 * dt, Math.min(0.2 * dt, this.rudderTarget - this.rudder));
    this.metrics.rudderRate = (this.rudder - prevR) / dt;
    for (const sl of this.sails) {
      const want = this.sailLevel >= sl.def.level ? 1 : 0;
      const rate = want > sl.fill ? 1 / 22 : 1 / 14;
      sl.fill += Math.max(-rate * dt, Math.min(rate * dt, want - sl.fill));
    }
    const want = input.portsOpen || [0, 0];
    for (let k = 0; k < 2; k++) this.portOpen[k] += Math.max(-0.5 * dt, Math.min(0.5 * dt, want[k] - this.portOpen[k]));
    this.updateFlooding(dt);
    this.sampleWater(dt);
    this.waterEntry(dt);
    const prevWet = this.metrics.wetArea;
    for (let i = 0; i < sub; i++) this.substep(h, time + i * h, i === sub - 1);
    this.metrics.wetRate = (this.metrics.wetArea - prevWet) / dt;
    this.updateMetrics();
  }

  // Note: Water entry after von Karman: a section that plunges in takes on added mass a = rho pi b^2 / 2 per metre, and the
  // Note: water resists with the momentum it gains, da/dt times the closing speed. The flare turns part of it aft.
  waterEntry(dt) {
    const list = this.slams, fwd = this.forward(), w = {}, P = v3(), Q = v3(), r = v3(), v = v3();
    list.length = 0;
    let total = 0;
    for (let i = 0; i < SLAM_S.length; i++) {
      const s = SLAM_S[i];
      for (let k = 0; k < 2; k++) {
        const sg = k ? -1 : 1, id = 2 * i + k, last = this.slamA[id];
        this.modelToWorld([0, 0, s], Q); this.modelToWorld([sg * 1.5, HULL.draft, s], P);
        this.ocean.sample(P[0], P[2], w);
        const upY = (P[1] - Q[1]) / HULL.draft;
        if (upY < 0.3) { this.slamA[id] = -1; continue; }
        const y = Math.min(HULL.draft + (w.h - P[1]) / upY, mainDeckY(s));
        const wet = y > 0 && s < sStem(y) && s > sStern(y);
        const b = wet ? halfBreadth(s, y) : 0;
        // Note: Each side carries half of the section's added mass.
        const a = RHO_WATER * Math.PI * b * b / 4;
        this.slamA[id] = a;
        if (last < 0 || a <= last || !(dt > 0)) continue;
        for (let c = 0; c < 3; c++) r[c] = P[c] - this.pos[c];
        this.pointVelocity(r, v);
        const close = w.vy - v[1] + (v[0] * fwd[0] + v[2] * fwd[2]) * fwd[1];
        if (close <= 0.2) continue;
        const F = Math.min((a - last) / dt, 0.8 * last / dt + 4e4) * close * SLAM_DS;
        const e = 0.1, ds = (halfBreadth(s - e, y) - halfBreadth(s + e, y)) / (2 * e), flare = (halfBreadth(s, y + e) - halfBreadth(s, y - e)) / (2 * e), dy = Math.max(0.35, flare);
        const aft = Math.max(-0.3, Math.min(1.2, ds / dy)) * F;
        // Note: Wagner's jet: the water squeezed out along a wedge runs at pi/2 times the closing speed over its slope.
        const jet = Math.min(8, 0.5 * Math.PI * close * Math.max(0, Math.min(2.5, flare)));
        list.push({ s, side: sg, close, jet, F, f: [-aft * fwd[0], F - aft * fwd[1], -aft * fwd[2]], r: [r[0], r[1], r[2]] });
        total += F;
      }
    }
    this.metrics.slamForce = total;
  }

  substep(dt, time, record) {
    const F = v3(), T = v3();
    const t = this._t;
    const addForce = (f, r) => {
      F[0] += f[0]; F[1] += f[1]; F[2] += f[2];
      cross(r, f, t.r);
      T[0] += t.r[0]; T[1] += t.r[1]; T[2] += t.r[2];
    };
    F[1] -= this.mass * G;
    const fwd = this.forward(t.f);
    // Note: Vertex world positions and depths below the local wave surface.
    const n = this.nV;
    const depth = this._depth || (this._depth = new Float64Array(n));
    const wpos = this.wv;
    for (let i = 0; i < n; i++) {
      this.toWorld(this.verts[i], wpos[i]);
      depth[i] = this.waterH[i] - wpos[i][1];
    }
    let wetArea = 0, wvx = 0, wvz = 0, wsum = 0;
    const rho = RHO_WATER;
    const cLin = 1100, cdQuad = 0.5 * rho * 0.9;
    const waterline = record ? [] : null;
    const pts = [v3(), v3(), v3(), v3()];
    const dps = [0, 0, 0, 0];
    const nrm = v3(), cen = v3(), rr = v3(), vp = v3(), vr = v3(), f = v3();
    const upB = qRotate(this.q, [0, 1, 0], v3()), rc = v3(), cRad = Math.max(0, this.cRad - cLin), aA = this.addedPerArea;
    const applyTri = (A, B, C, da, db, dc, triNormal, area, wvel, ay, met, loss) => {
      if (area < 1e-6) return;
      const dcn = (da + db + dc) / 3;
      cen[0] = (A[0] + B[0] + C[0]) / 3; cen[1] = (A[1] + B[1] + C[1]) / 3; cen[2] = (A[2] + B[2] + C[2]) / 3;
      rr[0] = cen[0] - this.pos[0]; rr[1] = cen[1] - this.pos[1]; rr[2] = cen[2] - this.pos[2];
      // Note: Under a crest the water itself accelerates downward and weighs less, so the pressure grows more slowly with
      // Note: depth than in still water (the Smith effect); in a trough it grows faster.
      const p = Math.max(0, rho * ((G + ay) * dcn - G * loss)) * area;
      f[0] = -p * triNormal[0]; f[1] = -p * triNormal[1]; f[2] = -p * triNormal[2];
      // Note: Radiation and cross-flow damping on the normal relative velocity; surge is handled by the resistance model.
      this.pointVelocity(rr, vp);
      vr[0] = vp[0] - wvel[0]; vr[1] = vp[1] - wvel[1]; vr[2] = vp[2] - wvel[2];
      const vf = dot(vr, fwd);
      vr[0] -= vf * fwd[0]; vr[1] -= vf * fwd[1]; vr[2] -= vf * fwd[2];
      const vn = dot(vr, triNormal);
      const damp = (cLin * vn + cdQuad * vn * Math.abs(vn) * (vn > 0 ? 1 : 0.45)) * area;
      f[0] -= damp * triNormal[0]; f[1] -= damp * triNormal[1]; f[2] -= damp * triNormal[2];
      addForce(f, rr);
      // Note: Strip theory in heave and pitch: the bottom makes waves by its vertical speed through the water, which
      // Note: damps it, and the water's own acceleration carries the hull's added mass along. Both act at the centreline.
      const flat = Math.max(0, -dot(triNormal, upB)) * area;
      if (flat > 0) {
        const al = dot(rr, fwd);
        rc[0] = al * fwd[0]; rc[1] = al * fwd[1]; rc[2] = al * fwd[2];
        this.pointVelocity(rc, vp);
        const vz = (vp[0] - wvel[0]) * upB[0] + (vp[1] - DEPTH_FADE * wvel[1]) * upB[1] + (vp[2] - wvel[2]) * upB[2];
        const fz = (aA * met - cRad * vz) * flat;
        f[0] = fz * upB[0]; f[1] = fz * upB[1]; f[2] = fz * upB[2];
        addForce(f, rc);
      }
      wetArea += area;
    };
    for (const tri of this.tris) {
      const i0 = tri[0], i1 = tri[1], i2 = tri[2];
      const d0 = depth[i0], d1 = depth[i1], d2 = depth[i2];
      if (d0 <= 0 && d1 <= 0 && d2 <= 0) continue;
      const P0 = wpos[i0], P1 = wpos[i1], P2 = wpos[i2];
      const ax = P1[0] - P0[0], ay = P1[1] - P0[1], az = P1[2] - P0[2];
      const bx = P2[0] - P0[0], by = P2[1] - P0[1], bz = P2[2] - P0[2];
      nrm[0] = ay * bz - az * by; nrm[1] = az * bx - ax * bz; nrm[2] = ax * by - ay * bx;
      const len = Math.hypot(nrm[0], nrm[1], nrm[2]);
      if (len < 1e-9) continue;
      nrm[0] /= len; nrm[1] /= len; nrm[2] /= len;
      const wv0 = this.waterVel[i0], wv1 = this.waterVel[i1], wv2 = this.waterVel[i2];
      const wvel = [(wv0[0] + wv1[0] + wv2[0]) / 3, (wv0[1] + wv1[1] + wv2[1]) / 3, (wv0[2] + wv1[2] + wv2[2]) / 3];
      wvx += wvel[0]; wvz += wvel[2]; wsum++;
      const loss = (this.shortLoss[i0] + this.shortLoss[i1] + this.shortLoss[i2]) / 3;
      const wAy = (this.waterAy[i0] + this.waterAy[i1] + this.waterAy[i2]) / 3, met = (this.metAy[i0] + this.metAy[i1] + this.metAy[i2]) / 3;
      if (d0 > 0 && d1 > 0 && d2 > 0) {
        applyTri(P0, P1, P2, d0, d1, d2, nrm, len / 2, wvel, wAy, met, loss);
        continue;
      }
      // Note: Clip against the waterline: one or two vertices submerged.
      const P = [P0, P1, P2], D = [d0, d1, d2];
      const sub = [0, 1, 2].filter((k) => D[k] > 0), dry = [0, 1, 2].filter((k) => D[k] <= 0);
      const lerp = (a, b, o) => { const tt = D[a] / (D[a] - D[b]); for (let k = 0; k < 3; k++) o[k] = P[a][k] + (P[b][k] - P[a][k]) * tt; return o; };
      const triArea = (A, B, C) => { const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2]; return 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx); };
      if (sub.length === 1) {
        const hI = sub[0];
        const I1 = lerp(hI, dry[0], pts[0]), I2 = lerp(hI, dry[1], pts[1]);
        applyTri(P[hI], I1, I2, D[hI], 0, 0, nrm, triArea(P[hI], I1, I2), wvel, wAy, met, loss);
        if (waterline) waterline.push([I1[0], I1[1], I1[2], I2[0], I2[1], I2[2]]);
      } else {
        const [h1, h2] = sub, l = dry[0];
        const I1 = lerp(h1, l, pts[0]), I2 = lerp(h2, l, pts[1]);
        applyTri(P[h1], P[h2], I2, D[h1], D[h2], 0, nrm, triArea(P[h1], P[h2], I2), wvel, wAy, met, loss);
        applyTri(P[h1], I2, I1, D[h1], 0, 0, nrm, triArea(P[h1], I2, I1), wvel, wAy, met, loss);
        if (waterline) waterline.push([I1[0], I1[1], I1[2], I2[0], I2[1], I2[2]]);
      }
    }
    for (const sl of this.slams) addForce(sl.f, sl.r);
    const meanWater = [wsum ? wvx / wsum : 0, 0, wsum ? wvz / wsum : 0];
    // Note: Calm-water resistance: ITTC-57 friction with form factor plus residuary wave-making.
    const vRel = [this.vel[0] - meanWater[0], this.vel[1], this.vel[2] - meanWater[2]];
    const u = dot(vRel, fwd);
    const Rn = Math.max(1e5, Math.abs(u) * this.Lwl / NU_WATER);
    const Cf = 0.075 / (Math.log10(Rn) - 2) ** 2;
    const Fn = Math.abs(u) / Math.sqrt(G * this.Lwl);
    const Ct = Cf * 1.22 + residuary(Fn) + 0.0004;
    const R = 0.5 * rho * wetArea * Ct * u * Math.abs(u);
    addForce([-R * fwd[0], -R * fwd[1], -R * fwd[2]], [0, 0, 0]);
    // Note: Low-aspect-ratio hull lift against leeway, and yaw damping.
    const side = qRotate(this.q, [1, 0, 0], t.e);
    const vLat = dot(vRel, side);
    const speed = Math.hypot(vRel[0], vRel[2]);
    const immersion = Math.min(1, wetArea / 380);
    const Y = -0.5 * rho * this.Lwl * HULL.draft * 0.55 * speed * vLat * immersion;
    addForce([Y * side[0], Y * side[1], Y * side[2]], [fwd[0] * 2.0, fwd[1] * 2.0, fwd[2] * 2.0]);
    const up = qRotate(this.q, [0, 1, 0], t.d);
    const yawRate = dot(this.omega, up);
    const Nr = -0.008 * 0.5 * rho * this.Lwl ** 4 * (speed + 0.25) * yawRate * immersion;
    T[0] += Nr * up[0]; T[1] += Nr * up[1]; T[2] += Nr * up[2];
    const rollRate = dot(this.omega, fwd);
    const Kp = -1.6e6 * rollRate;
    T[0] += Kp * fwd[0]; T[1] += Kp * fwd[1]; T[2] += Kp * fwd[2];
    this.rudderForce(addForce, meanWater, fwd);
    this.sailForces(addForce, time, dt, record);
    this.windage(addForce, time);
    if (this.flood.mass > 1) {
      const fl = this.flood;
      const r = qRotate(this.q, [fl.x - this.cog[0], fl.y - this.cog[1], fl.z - this.cog[2]], v3());
      addForce([0, -fl.mass * G, 0], r);
    }
    if (this.deckWater.mass > 1) {
      const dw = this.deckWater;
      const r = qRotate(this.q, [dw.x - this.cog[0], dw.y - this.cog[1], dw.z - this.cog[2]], v3());
      addForce([0, -dw.mass * G, 0], r);
    }
    for (const imp of this.impulses) addForce([imp.f[0] / dt, imp.f[1] / dt, imp.f[2] / dt], [imp.r[0], imp.r[1], imp.r[2]]);
    this.impulses.length = 0;
    // Note: Integrate in the body frame with added mass and added inertia per axis.
    const Fb = qRotateInv(this.q, F, v3()), Tb = qRotateInv(this.q, T, v3());
    const vb = qRotateInv(this.q, this.vel, v3()), wb = qRotateInv(this.q, this.omega, v3());
    const mw = this.flood.mass;
    const ax = [Fb[0] / (this.mass + mw + this.addedMass[0]), Fb[1] / (this.mass + mw + this.addedMass[1]), Fb[2] / (this.mass + mw + this.addedMass[2])];
    const I = this.inertia, Ia = this.addedInertia;
    const Iw = [I[0] * wb[0], I[1] * wb[1], I[2] * wb[2]];
    const gyro = cross(wb, Iw, v3());
    const al = [(Tb[0] - gyro[0]) / (I[0] + Ia[0]), (Tb[1] - gyro[1]) / (I[1] + Ia[1]), (Tb[2] - gyro[2]) / (I[2] + Ia[2])];
    for (let k = 0; k < 3; k++) { vb[k] += ax[k] * dt; wb[k] += al[k] * dt; }
    qRotate(this.q, vb, this.vel);
    qRotate(this.q, wb, this.omega);
    for (let k = 0; k < 3; k++) this.pos[k] += this.vel[k] * dt;
    const [qx, qy, qz, qw] = this.q, [wx, wy, wz] = this.omega;
    const nq = [qx + 0.5 * dt * (wx * qw + wy * qz - wz * qy), qy + 0.5 * dt * (wy * qw + wz * qx - wx * qz), qz + 0.5 * dt * (wz * qw + wx * qy - wy * qx), qw + 0.5 * dt * (-wx * qx - wy * qy - wz * qz)];
    const ql = Math.hypot(...nq);
    this.q = nq.map((c) => c / ql);
    this.metrics.wetArea = wetArea;
    this.meanWater = meanWater;
    if (record) this.metrics.waterline = waterline;
  }

  // Note: Orifice and weir flow through each open port whose sill is below the local wave surface.
  updateFlooding(dt) {
    const fl = this.flood;
    const b = LOWER_PORTS.size, g2 = Math.sqrt(2 * G);
    let q = 0;
    for (const p of this.ports) {
      const open = this.portOpen[p.side > 0 ? 0 : 1];
      if (open < 0.02) continue;
      const hp = b * Math.min(1, open * 1.4);
      const w = this.modelToWorld(p.local);
      const h = this.ocean.height(w[0], w[2]) - w[1];
      if (h <= 0) continue;
      q += h < hp ? 0.6 * (2 / 3) * b * g2 * Math.pow(h, 1.5) : 0.6 * b * hp * Math.sqrt(2 * G * (h - hp / 2));
    }
    // Note: Two chain pumps manned continuously, roughly two tonnes a minute together.
    const pumped = fl.mass > 0 ? Math.min(fl.mass, this.pumpRate * RHO_WATER * dt) : 0;
    fl.mass += q * RHO_WATER * dt - pumped;
    fl.inflow = q;
    fl.pumped = pumped / dt;
    // Note: Water runs downhill in the hold; a shallow layer piles against the low side (free-surface effect).
    const gb = qRotateInv(this.q, [0, -1, 0], v3());
    const depth = fl.mass / RHO_WATER / this.holdArea;
    const halfW = Math.min(3.6, 1.8 + depth * 2.0) * 0.85;
    const tx = halfW * Math.tanh(gb[0] / 0.035);
    const tz = this.cog[2] + 9 * Math.tanh(gb[2] / 0.03);
    const k = Math.min(1, dt / 2.2);
    fl.x += (tx - fl.x) * k;
    fl.z += (tz - fl.z) * k;
    fl.y = 0.9 + depth * 0.5;
  }

  rudderForce(addForce, meanWater, fwd) {
    const t = this._t;
    const local = [0 - this.cog[0], 2.4 - this.cog[1], sStern(2.4) - 0.9 - this.cog[2]];
    const r = qRotate(this.q, local, v3());
    const wpos = [this.pos[0] + r[0], this.pos[1] + r[1], this.pos[2] + r[2]];
    const wh = this.ocean.height(wpos[0], wpos[2]);
    const bottom = wpos[1] - 2.7, top = wpos[1] + 3.2;
    const imm = Math.max(0, Math.min(1, (wh - bottom) / (top - bottom)));
    if (imm <= 0) return;
    const vp = this.pointVelocity(r, v3());
    const w = [meanWater[0] - vp[0], -vp[1], meanWater[2] - vp[2]];
    const ws = Math.hypot(w[0], w[1], w[2]);
    if (ws < 1e-3) return;
    const d = this.rudder;
    const n = qRotate(this.q, [Math.cos(d), 0, -Math.sin(d)], t.a);
    const sa = dot(w, n) / ws;
    const alpha = Math.asin(Math.max(-1, Math.min(1, Math.abs(sa))));
    // Note: Low-aspect flat-plate normal force with soft stall near 35 degrees.
    const cn = Math.min(2.9 * Math.sin(alpha), 1.05 + 0.2 * Math.sin(alpha));
    const A = 5.6 * imm;
    const mag = 0.5 * RHO_WATER * A * ws * ws * cn * Math.sign(sa);
    addForce([mag * n[0], mag * n[1], mag * n[2]], r);
    void fwd;
  }

  sailForces(addForce, time, dt, record) {
    const t = this._t;
    let luffTotal = 0;
    for (const sl of this.sails) {
      const def = sl.def;
      if (sl.fill < 0.02) { sl.billow = 0; sl.luff = 0; sl.force = 0; continue; }
      const ceLocal = this.sailCE(sl, sl.brace);
      const r = qRotate(this.q, [ceLocal[0] - this.cog[0], ceLocal[1] - this.cog[1], ceLocal[2] - this.cog[2]], v3());
      const wp = [this.pos[0] + r[0], this.pos[1] + r[1], this.pos[2] + r[2]];
      const tw = this.wind.at(wp[0], Math.max(1, wp[1]), wp[2]);
      const vp = this.pointVelocity(r, v3());
      const aw = [tw.x - vp[0], tw.y - vp[1], tw.z - vp[2]];
      const awL = qRotateInv(this.q, aw, v3());
      // Note: Crew trims yards and lateen sheets toward the best drive, limited by the rigging.
      if (record) {
        let best = sl.brace, bestScore = -Infinity;
        const lim = def.maxBrace;
        for (let k = 0; k <= 24; k++) {
          const b = -lim + 2 * lim * k / 24;
          const res = this.sailAero(def, b, awL);
          const score = res.fz - 0.12 * Math.abs(res.fx);
          if (score > bestScore + 1e-9) { bestScore = score; best = b; }
        }
        sl.braceTarget = best;
      }
      const tgt = sl.braceTarget ?? sl.brace;
      sl.brace += Math.max(-0.11 * dt, Math.min(0.11 * dt, tgt - sl.brace));
      const res = this.sailAero(def, sl.brace, awL);
      const q = 0.5 * RHO_AIR * (awL[0] ** 2 + awL[1] ** 2 + awL[2] ** 2);
      const scale = q * sl.area * sl.fill;
      const fL = [res.fx * scale, res.fy * scale, res.fz * scale];
      const fW = qRotate(this.q, fL, t.b);
      addForce([fW[0], fW[1], fW[2]], r);
      sl.force = Math.hypot(...fL);
      sl.alpha = res.alpha;
      sl.luff = sl.fill * res.luff;
      sl.billow = res.side * Math.min(1, 0.3 + q / 160) * (1 - 0.8 * res.luff);
      luffTotal += sl.luff * sl.area * Math.sqrt(q);
    }
    this.metrics.luff = luffTotal;
  }

  // Note: Normalised sail force (per unit dynamic pressure and area) in the ship frame for a trim angle.
  sailAero(def, brace, awL) {
    const wl = Math.hypot(awL[0], awL[2]);
    if (wl < 0.05) return { fx: 0, fy: 0, fz: 0, alpha: 0, luff: 1, side: 0 };
    const wx = awL[0] / wl, wz = awL[2] / wl;
    let nx, nz;
    if (def.type === 'lateen') { nx = Math.cos(brace); nz = -Math.sin(brace); } else { nx = Math.sin(brace); nz = Math.cos(brace); }
    let c = wx * nx + wz * nz;
    const side = c >= 0 ? 1 : -1;
    if (c < 0) { nx = -nx; nz = -nz; c = -c; }
    const alpha = Math.asin(Math.min(1, c));
    const s2 = Math.sin(2 * alpha), sn = Math.sin(alpha);
    let cl, cd, luff;
    if (def.type === 'lateen') {
      luff = 1 - smooth(0.05, 0.16, alpha);
      cl = 1.4 * s2 * (1 - luff); cd = 0.07 + 1.15 * sn * sn;
    } else {
      luff = 1 - smooth(0.07, 0.22, alpha);
      cl = 1.15 * s2 * (1 - luff); cd = 0.1 + 1.1 * sn * sn;
    }
    let lx = nx - c * wx, lz = nz - c * wz;
    const ll = Math.hypot(lx, lz) || 1;
    lx /= ll; lz /= ll;
    return { fx: cl * lx + cd * wx, fy: 0, fz: cl * lz + cd * wz, alpha, luff, side };
  }

  sailCE(sl, brace) {
    const def = sl.def;
    if (def.type === 'lateen') {
      const m = MASTS[def.mast];
      const cs = (def.A[0] + def.P[0] + def.C[0]) / 3, cy = (def.A[1] + def.P[1] + def.C[1]) / 3;
      const ys = def.P[1] + (cy - def.P[1]) * sl.fill;
      return [Math.sin(brace) * cs, ys, m.s + Math.cos(brace) * cs];
    }
    let s, y;
    if (def.type === 'sprit') { const p = spritYardPos(); s = p.s; y = p.y; } else { s = MASTS[def.mast].s + 0.7; y = def.yardY; }
    return [0, y - 0.3 - 0.45 * def.drop * sl.fill, s];
  }

  windage(addForce, time) {
    const r = qRotate(this.q, [0, 10 - this.cog[1], -2 - this.cog[2]], v3());
    const wp = [this.pos[0] + r[0], this.pos[1] + r[1], this.pos[2] + r[2]];
    const tw = this.wind.at(wp[0], Math.max(1, wp[1]), wp[2]);
    const vp = this.pointVelocity(r, v3());
    const aw = qRotateInv(this.q, [tw.x - vp[0], 0, tw.z - vp[2]], v3());
    const sp = Math.hypot(aw[0], aw[2]);
    // Note: Hull, castles, spars and rigging: effective drag areas athwartships and fore-and-aft.
    const fL = [0.5 * RHO_AIR * 260 * sp * aw[0], 0, 0.5 * RHO_AIR * 105 * sp * aw[2]];
    addForce(qRotate(this.q, fL, v3()), r);
    void time;
  }

  applyImpulse(worldImpulse, worldPoint) {
    this.impulses.push({ f: worldImpulse, r: [worldPoint[0] - this.pos[0], worldPoint[1] - this.pos[1], worldPoint[2] - this.pos[2]] });
  }

  updateMetrics() {
    const fwd = this.forward();
    const up = qRotate(this.q, [0, 1, 0], v3());
    const side = qRotate(this.q, [1, 0, 0], v3());
    const mw = this.meanWater || [0, 0, 0];
    const m = this.metrics;
    m.speed = (this.vel[0] - mw[0]) * fwd[0] + (this.vel[2] - mw[2]) * fwd[2];
    m.sog = Math.hypot(this.vel[0], this.vel[2]);
    m.heel = Math.asin(Math.max(-1, Math.min(1, side[1])));
    m.pitch = Math.asin(Math.max(-1, Math.min(1, fwd[1])));
    m.rollRate = dot(this.omega, fwd);
    m.pitchRate = dot(this.omega, side);
    m.yawRate = dot(this.omega, up);
    m.heading = (Math.atan2(fwd[0], -fwd[2]) * 180 / Math.PI + 360) % 360;
    const r = [0, 18 - this.cog[1], 0];
    const rw = qRotate(this.q, r, v3());
    const tw = this.wind.at(this.pos[0] + rw[0], this.pos[1] + rw[1], this.pos[2] + rw[2]);
    const vp = this.pointVelocity(rw, v3());
    const aw = qRotateInv(this.q, [tw.x - vp[0], 0, tw.z - vp[2]], v3());
    m.apparentLocal = { x: aw[0], y: 0, z: aw[2] };
    m.apparent = Math.hypot(aw[0], aw[2]);
    m.trueWind = Math.hypot(tw.x, tw.z);
    const bow = this.modelToWorld([0, HULL.draft + 1.5, 15]);
    const stern = this.modelToWorld([0, HULL.draft + 1.5, -14]);
    m.bowImmersion = this.ocean.height(bow[0], bow[2]) - bow[1];
    m.sternImmersion = this.ocean.height(stern[0], stern[2]) - stern[1];
  }
}
