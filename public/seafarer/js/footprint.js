import { RHO_WATER } from './config.js';

// Note: Interactive wave grid shared by the hull footprint (CPU) and the wave simulation (GPU).
export const SIM = { N: 512, dx: 0.5, win: 128 };

// Note: Length in seconds of sailing over which the flow closes again behind the blunt stern.
const WAKE_T = 1.1;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Note: Rasterises the physics hull from above into a ship-centred window of sim cells.
// Note: Channel 0 is the pressure head that drives the waves, channel 1 hides the sea inside a dry hull,
// Note: channel 2 is the run-up where water climbs the hull before it peels off as a sheet,
// Note: channel 3 is the immersed hull as a soft solid (1 inside, fading over about 2 m), which steers foam around it.
export class HullFootprint {
  constructor(physics, n = SIM.win, dx = SIM.dx) {
    this.physics = physics;
    this.n = n;
    this.dx = dx;
    const sz = n * n;
    this.bottom = new Float32Array(sz);
    this.top = new Float32Array(sz);
    this.amb = new Float32Array(sz);
    this.tmp = new Float32Array(sz);
    this.data = new Float32Array(sz * 4);
    this.i0 = 0;
    this.j0 = 0;
    this.w = physics.verts.map(() => new Float64Array(3));
  }

  // Note: runup, if given, lists per hull side the waterline stations {x, z, nx, nz, R, ok} from SpraySheets.
  update(runup) {
    const p = this.physics, n = this.n, dx = this.dx;
    const { bottom, top, amb } = this;
    this.i0 = Math.floor(p.pos[0] / dx) - n / 2;
    this.j0 = Math.floor(p.pos[2] / dx) - n / 2;
    bottom.fill(Infinity);
    top.fill(-Infinity);
    for (let i = 0; i < p.nV; i++) p.toWorld(p.verts[i], this.w[i]);
    // Note: Cell (i, j) of the window has its centre at world ((i0 + i + 0.5) dx, (j0 + j + 0.5) dx).
    const ox = this.i0 + 0.5, oz = this.j0 + 0.5, inv = 1 / dx;
    for (const t of p.tris) {
      const A = this.w[t[0]], B = this.w[t[1]], C = this.w[t[2]];
      const ax = A[0] * inv - ox, az = A[2] * inv - oz;
      const bx = B[0] * inv - ox, bz = B[2] * inv - oz;
      const cx = C[0] * inv - ox, cz = C[2] * inv - oz;
      const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (Math.abs(area) < 1e-9) continue;
      const lo = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), hi = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx)));
      const loz = Math.max(0, Math.ceil(Math.min(az, bz, cz))), hiz = Math.min(n - 1, Math.floor(Math.max(az, bz, cz)));
      // Note: Only the long waves: the wave simulation adds the 3.6-48 m band to the pressure head itself.
      const ha = p.waterHLong[t[0]], hb = p.waterHLong[t[1]], hc = p.waterHLong[t[2]];
      const ia = 1 / area;
      for (let j = loz; j <= hiz; j++) {
        for (let i = lo; i <= hi; i++) {
          const wa = ((bx - i) * (cz - j) - (bz - j) * (cx - i)) * ia;
          const wb = ((cx - i) * (az - j) - (cz - j) * (ax - i)) * ia;
          const wc = 1 - wa - wb;
          if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
          const y = wa * A[1] + wb * B[1] + wc * C[1];
          const k = j * n + i;
          if (y < bottom[k]) { bottom[k] = y; amb[k] = wa * ha + wb * hb + wc * hc; }
          if (y > top[k]) top[k] = y;
        }
      }
    }
    const d = this.data, tmp = this.tmp;
    let immersed = 0;
    for (let k = 0; k < n * n; k++) {
      d[4 * k] = 0; d[4 * k + 1] = 0; d[4 * k + 2] = 0; d[4 * k + 3] = 0;
      if (bottom[k] === Infinity) { tmp[k] = 0; continue; }
      const col = Math.max(0, Math.min(amb[k] - bottom[k], top[k] - bottom[k]));
      immersed += col;
      // Note: A deck awash still displaces its hull; a deeply submerged hull barely lifts the surface.
      tmp[k] = col * (1 - smooth(0.5, 6.0, amb[k] - top[k]));
    }
    // Note: Floodwater inside the hull belongs to the sea, so a sinking ship displaces little more than its own weight.
    immersed *= dx * dx;
    const flood = (p.flood ? p.flood.mass : 0) / RHO_WATER;
    const keep = immersed > 1 ? Math.max(0, (immersed - flood) / immersed) : 1;
    if (keep < 1) for (let k = 0; k < n * n; k++) tmp[k] *= keep;
    // Note: Two separable [1 2 1] passes soften the wall step and its spectral ringing.
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < n; j++) {
        const r = j * n;
        let prev = 0, cur = tmp[r];
        for (let i = 0; i < n; i++) {
          const next = i < n - 1 ? tmp[r + i + 1] : 0;
          d[4 * (r + i)] = 0.25 * prev + 0.5 * cur + 0.25 * next;
          prev = cur; cur = next;
        }
      }
      for (let i = 0; i < n; i++) {
        let prev = 0, cur = d[4 * i];
        for (let j = 0; j < n; j++) {
          const next = j < n - 1 ? d[4 * ((j + 1) * n + i)] : 0;
          tmp[j * n + i] = 0.25 * prev + 0.5 * cur + 0.25 * next;
          prev = cur; cur = next;
        }
      }
    }
    for (let k = 0; k < n * n; k++) d[4 * k] = tmp[k];
    // Note: The dry interior, eroded by one cell so the filtered edge stays inside the planking.
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i;
        if (bottom[k] === Infinity) continue;
        if (bottom[k - 1] === Infinity || bottom[k + 1] === Infinity || bottom[k - n] === Infinity || bottom[k + n] === Infinity
          || bottom[k - n - 1] === Infinity || bottom[k - n + 1] === Infinity || bottom[k + n - 1] === Infinity || bottom[k + n + 1] === Infinity) continue;
        const sub = amb[k] - top[k];
        d[4 * k + 1] = Math.max(0, amb[k] - bottom[k] + 0.3) * (1 - smooth(-0.25, 0.25, sub));
      }
    }
    this.separation();
    if (runup) this.rasterRunup(runup);
    this.solid();
    return this;
  }

  // Note: Real water cannot follow a full stern: the flow separates and drags a wake along, so for the waves the hull ends
  // Note: in a tapering tail. Without it the stern wave outgrows U^2 / 2g, the most that moving water can climb.
  separation() {
    const p = this.physics, U = Math.min(7, p.metrics.speed);
    if (!(U > 0.3)) return;
    const n = this.n, d = this.data, f = p.forward(), fl = Math.hypot(f[0], f[2]);
    if (fl < 0.3) return;
    const fx = f[0] / fl, fz = f[2] / fl, keep = Math.exp(-this.dx / (WAKE_T * U));
    const cx = p.pos[0] / this.dx - this.i0 - 0.5, cz = p.pos[2] / this.dx - this.j0 - 0.5;
    const from = -3 / this.dx, sx = fx > 0 ? 1 : -1, sz = fz > 0 ? 1 : -1, ax = Math.abs(fx), az = Math.abs(fz);
    // Note: Cells are visited from the bow aft, so each reads its finished neighbours one cell ahead.
    for (let b = 1; b < n - 1; b++) for (let a = 1; a < n - 1; a++) {
      const i = sx > 0 ? n - 1 - a : a, j = sz > 0 ? n - 1 - b : b;
      if ((i - cx) * fx + (j - cz) * fz > from) continue;
      const k = 4 * (j * n + i), kx = k + 4 * sx, kz = k + 4 * sz * n, kd = kz + 4 * sx;
      const ahead = d[k] * (1 - ax) * (1 - az) + d[kx] * ax * (1 - az) + d[kz] * (1 - ax) * az + d[kd] * ax * az;
      d[k] = Math.max(d[k], ahead * keep);
    }
  }

  // Note: Immersed hull cells blurred wide; its downhill gradient points away from the hull.
  solid() {
    const n = this.n, d = this.data, { bottom, amb } = this;
    const a = this.top, b = this.tmp;
    // Note: Only the box around the immersed cells, widened by the blur's reach, is worked on.
    let i0 = n, i1 = -1, j0 = n, j1 = -1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, on = bottom[k] !== Infinity && amb[k] > bottom[k] + 0.05;
      a[k] = on ? 1 : 0; b[k] = 0;
      if (on) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    }
    if (i1 >= 0) {
      i0 = Math.max(1, i0 - 11); i1 = Math.min(n - 2, i1 + 11); j0 = Math.max(1, j0 - 11); j1 = Math.min(n - 2, j1 + 11);
      for (let pass = 0; pass < 10; pass++) {
        for (let j = j0; j <= j1; j++) for (let k = j * n + i0, e = j * n + i1; k <= e; k++) b[k] = 0.25 * a[k - 1] + 0.5 * a[k] + 0.25 * a[k + 1];
        for (let j = j0; j <= j1; j++) for (let k = j * n + i0, e = j * n + i1; k <= e; k++) a[k] = 0.25 * b[k - n] + 0.5 * b[k] + 0.25 * b[k + n];
      }
    }
    for (let k = 0; k < n * n; k++) d[4 * k + 3] = a[k];
  }

  // Note: The water climbing the hull, R at the planking, falling off outward over a ridge about as wide as it is high.
  rasterRunup(runup) {
    const n = this.n, dx = this.dx, d = this.data, mound = this.tmp;
    mound.fill(0);
    for (const st of runup) {
      for (let a = 0; a < st.length - 1; a++) {
        const A = st[a], B = st[a + 1];
        if (!A.ok || !B.ok || (A.R <= 0.01 && B.R <= 0.01)) continue;
        const wMax = 0.5 + 1.2 * Math.max(A.R, B.R), reach = 3.5 * wMax;
        const i0 = Math.max(0, Math.floor((Math.min(A.x, B.x) - reach) / dx - this.i0 - 0.5));
        const i1 = Math.min(n - 1, Math.ceil((Math.max(A.x, B.x) + reach) / dx - this.i0 - 0.5));
        const j0 = Math.max(0, Math.floor((Math.min(A.z, B.z) - reach) / dx - this.j0 - 0.5));
        const j1 = Math.min(n - 1, Math.ceil((Math.max(A.z, B.z) + reach) / dx - this.j0 - 0.5));
        const ex = B.x - A.x, ez = B.z - A.z, el = ex * ex + ez * ez || 1;
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const k = j * n + i;
            if (d[4 * k + 1] > 0) continue;
            const cx = (this.i0 + i + 0.5) * dx, cz = (this.j0 + j + 0.5) * dx;
            const t = Math.max(0, Math.min(1, ((cx - A.x) * ex + (cz - A.z) * ez) / el));
            const px = A.x + ex * t, pz = A.z + ez * t;
            const nx = A.nx + (B.nx - A.nx) * t, nz = A.nz + (B.nz - A.nz) * t;
            const ox = cx - px, oz = cz - pz;
            // Note: Only on the water side of the planking.
            if (ox * nx + oz * nz < -0.6 * dx) continue;
            const R = A.R + (B.R - A.R) * t, w = 0.5 + 1.2 * R;
            const v = R * Math.exp(-Math.hypot(ox, oz) / w);
            if (v > d[4 * k + 2]) d[4 * k + 2] = v;
            const sl = (A.slap + (B.slap - A.slap) * t) * Math.exp(-Math.hypot(ox, oz) / w);
            if (sl > mound[k]) mound[k] = sl;
          }
        }
      }
    }
    // Note: Water thrown up by a striking crest weighs on the sea as it falls back; as pressure head it makes the wave
    // Note: simulation raise a mound there and send it out as the thrown-back wave.
    for (let k = 0; k < n * n; k++) if (mound[k] > 0) d[4 * k] += 0.35 * mound[k];
  }

  // Note: Volume of the pressure head in cubic metres; equals the displacement in calm water.
  volume() {
    let v = 0;
    for (let k = 0; k < this.n * this.n; k++) v += this.data[4 * k];
    return v * this.dx * this.dx;
  }
}
