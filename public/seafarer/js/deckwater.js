import { G, RHO_WATER } from './config.js';
import { HULL, UPPER_PORTS, sStern, sStem, halfBreadth, mainDeckY, topY } from './hull.js';

// Note: Water on deck as a shallow layer on a grid fixed to the ship (model frame: x to port, s forward).
// Note: Columns exchange water through virtual pipes driven by the head difference in the ship's own frame, so the
// Note: layer runs to the low side as the ship heels and pitches, pours down from the castles and piles on the bulwarks.
// Note: The sea comes aboard as weir flow where it stands above the rail; it leaves over the rail and through the
// Note: openings that exist in the bulwark: the waist gunports (sill above the deck) and scuppers at deck level.
export const DECK = { dx: 0.25, x0: -5.5, s0: -19.5, nx: 44, ns: 164, stS0: -18, stN: 39 };

// Note: Deck height at station s: poop, quarterdeck, waist and forecastle.
export function deckBedY(s) {
  if (s <= HULL.poopFront) return HULL.poop - 1.0;
  if (s <= HULL.sterncastleFront) return HULL.tolda - 1.0;
  if (s >= HULL.forecastleBack) return HULL.forecastle - 1.0;
  return mainDeckY(s);
}

const WEIR = 0.55 * Math.sqrt(G);
// Note: Scuppers sit between the waist guns; each is a slot 0.5 m long and 0.14 m high at deck level.
export const SCUPPERS = { s: [-1.7, 0.9, 3.5, 6.1, 8.7], width: 0.5, height: 0.14 };
const PORT_SILL = 0.55 - UPPER_PORTS.size / 2;

export class DeckWater {
  constructor({ scupper = 1, friction = 0.03, loss = 0.25, viscosity = 0.08 } = {}) {
    const { nx, ns, dx, x0, s0, stN } = DECK;
    const n = nx * ns;
    this.friction = friction;
    this.loss = loss;
    this.viscosity = viscosity;
    this.tmp = new Float32Array(n);
    this.h = new Float32Array(n);
    this.qx = new Float32Array(n);
    this.qs = new Float32Array(n);
    this.bed = new Float32Array(n);
    this.inside = new Uint8Array(n);
    this.phi = new Float32Array(n);
    this.scale = new Float32Array(n);
    this.foam = new Float32Array(n);
    this.gain = new Float32Array(n);
    this.tex = new Float32Array(n * 4);
    this.X = Float32Array.from({ length: nx }, (_, i) => x0 + (i + 0.5) * dx);
    this.S = Float32Array.from({ length: ns }, (_, j) => s0 + (j + 0.5) * dx);
    for (let j = 0; j < ns; j++) {
      const s = this.S[j], b = deckBedY(s);
      const open = s > sStern(b) + 0.3 && s < sStem(b) - 0.3;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        this.bed[k] = b;
        this.inside[k] = open && Math.abs(this.X[i]) < halfBreadth(s, b) - 0.2 ? 1 : 0;
      }
    }
    // Note: Pipes join neighbouring deck cells; edges are the cell faces on a bulwark.
    const px = [], ps = [], edges = [], halo = [];
    for (let j = 0; j < ns; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const nb = [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]];
      if (this.inside[k]) {
        if (i + 1 < nx && this.inside[k + 1]) px.push(k);
        if (j + 1 < ns && this.inside[k + nx]) ps.push(k);
        for (const [a, b] of nb) {
          if (a >= 0 && a < nx && b >= 0 && b < ns && this.inside[b * nx + a]) continue;
          const s = this.S[j], st = Math.max(0, Math.min(stN - 1.001, (s - DECK.stS0)));
          // Note: The pipe leading inboard from this edge, so boarding water arrives with its inward run.
          const di = a - i, dj = b - j, ki = k - di - dj * nx;
          const inb = i - di >= 0 && i - di < nx && j - dj >= 0 && j - dj < ns && this.inside[ki];
          edges.push({ k, wallH: topY(s) - this.bed[k], side: this.X[i] >= 0 ? 0 : 1, st0: Math.floor(st), stT: st - Math.floor(st),
            q: inb ? (di ? this.qx : this.qs) : null, qi: di + dj > 0 ? ki : k, qsign: di + dj > 0 ? -1 : 1 });
        }
      } else {
        const from = nb.filter(([a, b]) => a >= 0 && a < nx && b >= 0 && b < ns && this.inside[b * nx + a]).map(([a, b]) => b * nx + a);
        if (from.length) { halo.push({ k, from }); this.bed[k] = this.bed[from[0]]; }
      }
    }
    this.px = Int32Array.from(px); this.ps = Int32Array.from(ps);
    this.edges = edges; this.halo = halo;
    // Note: Openings in the waist bulwark, each on the outermost deck cells beside it: sill and top above the deck, width.
    this.drains = [];
    const hole = (side, s, sill, top, width, kind) => {
      const cellsWide = Math.max(1, Math.round(width / dx));
      for (let c = 0; c < cellsWide; c++) {
        const j = Math.floor((s - width / 2 - s0) / dx + 0.5) + c;
        if (j < 0 || j >= ns) continue;
        let i = side === 0 ? nx - 1 : 0;
        while (i >= 0 && i < nx && !this.inside[j * nx + i]) i += side === 0 ? -1 : 1;
        if (i < 0 || i >= nx) continue;
        const st = Math.max(0, Math.min(stN - 1.001, this.S[j] - DECK.stS0));
        this.drains.push({ k: j * nx + i, side, s, sill, top, width: width / cellsWide * scupper, kind, st0: Math.floor(st), stT: st - Math.floor(st), rail: topY(s) - this.bed[j * nx + i] });
      }
    };
    if (scupper > 0) for (let side = 0; side < 2; side++) {
      for (const s of UPPER_PORTS.s) hole(side, s, PORT_SILL, PORT_SILL + UPPER_PORTS.size, UPPER_PORTS.size, 'port');
      for (const s of SCUPPERS.s) hole(side, s, 0, SCUPPERS.height, SCUPPERS.width, 'scupper');
    }
    this.drainSpill = new Float32Array(this.drains.length);
    // Note: Sea stations along both rails (side 0 is port, +x): head of the sea over the rail top, in metres.
    this.heads = new Float32Array(2 * stN).fill(-10);
    this.spillOver = new Float32Array(2 * stN);
    this.headsRaw = new Float32Array(2 * stN);
    // Note: Sea level against the rail and how fast it climbs the side (m/s), which is what a crest striking the hull does.
    this.seaRaw = new Float32Array(2 * stN);
    this.seaPrev = new Float32Array(2 * stN);
    this.rise = new Float32Array(2 * stN);
    this._riseInit = false;
    this._since = 0;
    this._stamp = -1;
    this._headsInit = false;
    this.gb = [0, -G, 0];
    this.cm = { mass: 0, x: 0, y: 0, z: 0 };
    this.boarded = 0;
    this.shed = 0;
    // Note: Optional probe of the drawn sea surface at the rail stations (see SeaProbe); without it the CPU ocean is used.
    this.probe = null;
    this._prevVel = null;
    this._acc = [0, 0, 0];
    this._p = new Float64Array(3);
    this._w = {};
  }

  reset() {
    this.h.fill(0); this.qx.fill(0); this.qs.fill(0); this.foam.fill(0);
    this._headsInit = false;
    this._riseInit = false;
    this.rise.fill(0);
    this._prevVel = null;
  }

  // Note: Rate at which the sea climbs the ship's side at station s (side 0 is port), in m/s.
  riseAt(side, s) {
    const st = Math.max(0, Math.min(DECK.stN - 1.001, s - DECK.stS0)), j = Math.floor(st), o = side * DECK.stN + j;
    return this.rise[o] + (this.rise[o + 1] - this.rise[o]) * (st - j);
  }

  // Note: Test and demo aid: a level layer of the given depth between two stations.
  fill(depth, sA = HULL.sterncastleFront, sB = HULL.forecastleBack) {
    const { nx, ns } = DECK;
    for (let j = 0; j < ns; j++) if (this.S[j] > sA && this.S[j] < sB) for (let i = 0; i < nx; i++) if (this.inside[j * nx + i]) this.h[j * nx + i] = depth;
  }

  volume() {
    let v = 0;
    for (let k = 0; k < this.h.length; k++) v += this.h[k];
    return v * DECK.dx * DECK.dx;
  }

  // Note: One explicit step; gb is the effective gravity in the ship's frame (x, up, s), heads the sea over each rail station.
  step(dt, gb = this.gb, heads = this.heads) {
    const { nx, dx } = DECK;
    const { h, qx, qs, bed, phi, scale, inside, X, S } = this;
    const gn = Math.max(1, -gb[1]), n = h.length, cf = this.friction, loss = this.loss, tmp = this.tmp;
    for (let k = 0; k < n; k++) if (inside[k]) phi[k] = gn * (bed[k] + h[k]) - gb[0] * X[k % nx] - gb[2] * S[(k / nx) | 0];
    const lim = 0.4 * dx / dt;
    const pipe = (q, list, off) => {
      for (let m = 0; m < list.length; m++) {
        const a = list[m], b = a + off;
        const hf = Math.max(bed[a] + h[a], bed[b] + h[b]) - Math.max(bed[a], bed[b]);
        if (hf <= 1e-4) { q[a] = 0; continue; }
        let f = q[a] + dt * hf * (phi[a] - phi[b]) / dx;
        // Note: Bed drag grows as the layer thins; the linear loss stands for guns, hatch, boat and gear in the way.
        f /= 1 + dt * (cf * Math.abs(f) / (hf * hf) + loss);
        if ((f > 0 && h[a] <= 0) || (f < 0 && h[b] <= 0)) f = 0;
        q[a] = Math.max(-lim * hf, Math.min(lim * hf, f));
      }
    };
    pipe(qx, this.px, 1);
    pipe(qs, this.ps, nx);
    // Note: Eddy viscosity: neighbouring pipes drag on each other, which kills grid-scale chop and breaks steep fronts.
    const nu = Math.min(0.2, this.viscosity * dt / (dx * dx));
    const mixq = (q, list) => {
      tmp.set(q);
      for (let m = 0; m < list.length; m++) {
        const a = list[m];
        q[a] += nu * (tmp[a - 1] + tmp[a + 1] + (a >= nx ? tmp[a - nx] : 0) + (a + nx < n ? tmp[a + nx] : 0) - 4 * tmp[a]);
      }
    };
    if (nu > 0) { mixq(qx, this.px); mixq(qs, this.ps); }
    // Note: No cell gives more than it holds: its outgoing pipes are scaled back together.
    scale.fill(0);
    for (let m = 0; m < this.px.length; m++) { const a = this.px[m], f = qx[a]; if (f > 0) scale[a] += f; else scale[a + 1] -= f; }
    for (let m = 0; m < this.ps.length; m++) { const a = this.ps[m], f = qs[a]; if (f > 0) scale[a] += f; else scale[a + nx] -= f; }
    for (let k = 0; k < n; k++) { const out = scale[k] * dt; scale[k] = out > h[k] * dx ? h[k] * dx / out : 1; }
    const move = (q, list, off) => {
      for (let m = 0; m < list.length; m++) {
        const a = list[m], b = a + off;
        const f = q[a] * (q[a] > 0 ? scale[a] : scale[b]);
        q[a] = f;
        const d = f * dt / dx;
        h[a] -= d; h[b] += d;
      }
    };
    move(qx, this.px, 1);
    move(qs, this.ps, nx);
    const cell = dx * dx, stN = DECK.stN;
    for (const e of this.edges) {
      const k = e.k, o = e.side * stN + e.st0;
      const head = heads[o] + (heads[o + 1] - heads[o]) * e.stT;
      const over = h[k] - e.wallH;
      if (over > 0 && head < over) {
        // Note: The layer stands above rail and sea: it pours over the rail.
        const hd = over - Math.max(0, head);
        const v = Math.min(WEIR * Math.pow(hd, 1.5) * dt / dx, hd * 0.5);
        h[k] -= v; this.spillOver[o] += v * cell; this.shed += v * cell;
      } else if (head > 0 && head > over) {
        // Note: The sea stands above the rail and the layer inside: it comes aboard.
        const hd = head - Math.max(0, over);
        const v = Math.min(WEIR * Math.pow(hd, 1.5) * dt / dx, hd * 0.25);
        h[k] += v; this.gain[k] += v; this.boarded += v * cell;
        // Note: It arrives running inboard at the rate it came over the rail.
        if (e.q) { const f = v * dx / dt; e.q[e.qi] = e.qsign > 0 ? Math.max(e.q[e.qi], f) : Math.min(e.q[e.qi], -f); }
      }
    }
    // Note: Gunports and scuppers: weir flow over the sill, orifice flow once the opening runs full; shut by a sea outside.
    const g2 = Math.sqrt(2 * G);
    for (let m = 0; m < this.drains.length; m++) {
      const d = this.drains[m], k = d.k, a = h[k] - d.sill;
      if (a <= 0.002) continue;
      const head = heads[d.side * stN + d.st0] + (heads[d.side * stN + d.st0 + 1] - heads[d.side * stN + d.st0]) * d.stT;
      if (head > -(d.rail - d.sill)) continue;
      const ht = d.top - d.sill;
      const Q = a < ht ? 0.6 * (2 / 3) * d.width * g2 * Math.pow(a, 1.5) : 0.6 * d.width * ht * Math.sqrt(2 * G * (a - ht / 2));
      const v = Math.min(Q * dt / cell, a * 0.5);
      h[k] -= v; this.drainSpill[m] += v * cell; this.shed += v * cell;
    }
    // Note: A film of a few millimetres does not flow; it soaks away through the deck seams.
    const soak = 0.0015 * dt;
    for (let k = 0; k < n; k++) {
      if (h[k] < 0) h[k] = 0;
      else if (h[k] > 0 && h[k] < 0.008) { const v = Math.min(h[k], soak); h[k] -= v; this.shed += v * cell; }
    }
  }

  // Note: Foam where the layer runs fast or fresh water lands; fills the texture (depth, flow x, flow s, foam).
  finish(dt) {
    const { nx } = DECK;
    const { h, qx, qs, foam, gain, inside, tex } = this;
    const decay = Math.exp(-dt / 4);
    let m = 0, mx = 0, my = 0, ms = 0;
    for (let k = 0; k < h.length; k++) {
      const o = 4 * k;
      if (!inside[k]) { tex[o] = tex[o + 1] = tex[o + 2] = tex[o + 3] = 0; continue; }
      const d = h[k], hd = Math.max(d, 0.03);
      const ux = 0.5 * (qx[k] + (k % nx ? qx[k - 1] : 0)) / hd, us = 0.5 * (qs[k] + (k >= nx ? qs[k - nx] : 0)) / hd;
      const sp2 = ux * ux + us * us;
      foam[k] = d > 0.002 ? Math.min(1, foam[k] * decay + dt * 0.5 * Math.min(1, sp2 / 6) + 6 * gain[k]) : 0;
      gain[k] = 0;
      tex[o] = d; tex[o + 1] = ux; tex[o + 2] = us; tex[o + 3] = foam[k];
      m += d; mx += d * this.X[k % nx]; my += d * (this.bed[k] + 0.5 * d); ms += d * this.S[(k / nx) | 0];
    }
    // Note: A rim of copied values lets the drawn sheet reach the planking instead of fading out short of it.
    for (const { k, from } of this.halo) {
      const o = 4 * k;
      for (let c = 0; c < 4; c++) { let v = 0; for (const f of from) v += tex[4 * f + c]; tex[o + c] = v / from.length; }
    }
    const cm = this.cm, cell = DECK.dx * DECK.dx;
    cm.mass = m * cell * RHO_WATER;
    if (m > 1e-9) { cm.x = mx / m; cm.y = my / m; cm.z = ms / m; }
  }

  // Note: Per frame: the ship's tilt and acceleration, the sea at the rails, then substeps within the wave-speed limit.
  update(dt, physics, ocean, waves, runup) {
    const { stN, stS0 } = DECK;
    const v = physics.vel, acc = this._acc;
    if (this._prevVel) for (let c = 0; c < 3; c++) {
      const a = Math.max(-6, Math.min(6, (v[c] - this._prevVel[c]) / dt));
      acc[c] += (a - acc[c]) * Math.min(1, dt * 8);
    }
    this._prevVel = [v[0], v[1], v[2]];
    // Note: Gravity less the ship's acceleration, turned into the ship's frame (inverse of its rotation).
    const [qx, qy, qz, qw] = physics.q;
    const gx = -acc[0], gy = -G - acc[1], gz = -acc[2];
    const tx = 2 * (qz * gy - qy * gz), ty = 2 * (qx * gz - qz * gx), tz = 2 * (qy * gx - qx * gy);
    this.gb[0] = gx + qw * tx + (qz * ty - qy * tz);
    this.gb[1] = gy + qw * ty + (qx * tz - qz * tx);
    this.gb[2] = gz + qw * tz + (qy * tx - qx * ty);
    const w = this._w;
    for (let side = 0; side < 2; side++) for (let j = 0; j < stN; j++) {
      const s = stS0 + j, y = topY(s);
      const o = side * stN + j, pr = this.probe;
      // Note: Just outside the widest part of the hull, so the point lies in open water whatever the tumblehome.
      const P = physics.modelToWorld([(side ? -1 : 1) * (Math.max(halfBreadth(s, HULL.maxBeamY), halfBreadth(s, Math.min(y, 12))) + 0.5), y, s], this._p);
      let head;
      if (pr && pr.valid) head = pr.h[o] - pr.y[o];
      else { ocean.sample(P[0], P[2], w); head = w.h + waves.heightAt(P[0], P[2]) - P[1]; }
      if (pr) { pr.points[4 * o] = P[0]; pr.points[4 * o + 1] = P[1]; pr.points[4 * o + 2] = P[2]; }
      this.seaRaw[o] = head;
      // Note: Water the hull drives up its side beyond the rail (see runup.js) comes over as a thin sheet.
      if (runup) {
        const jr = Math.round((s - runup.stationS[0]) / (runup.stationS[1] - runup.stationS[0]));
        const ru = runup.runup[side][jr];
        if (ru && ru.over > 0) head = Math.max(head, -0.05) + 0.5 * ru.over;
      }
      this.headsRaw[o] = head;
    }
    // Note: The climb rate is taken between two answers of the probe, which come a frame or two apart.
    this._since += dt;
    const pr = this.probe, fresh = pr ? pr.valid && pr.stamp !== this._stamp : true;
    if (fresh) {
      if (this._riseInit) {
        const T = Math.max(this._since, 1 / 240), kr = Math.min(1, T / 0.12);
        for (let o = 0; o < 2 * stN; o++) this.rise[o] += (Math.max(-12, Math.min(12, (this.seaRaw[o] - this.seaPrev[o]) / T)) - this.rise[o]) * kr;
      }
      this.seaPrev.set(this.seaRaw);
      this._riseInit = true; this._since = 0;
      if (pr) this._stamp = pr.stamp;
    }
    // Note: The probe carries every ripple; the rail only feels what lasts a moment and spans a metre or two.
    const kf = this._headsInit ? Math.min(1, dt / 0.15) : 1;
    this._headsInit = true;
    for (let side = 0; side < 2; side++) for (let j = 0; j < stN; j++) {
      const o = side * stN + j, r = this.headsRaw;
      const sm = 0.25 * r[side * stN + Math.max(0, j - 1)] + 0.5 * r[o] + 0.25 * r[side * stN + Math.min(stN - 1, j + 1)];
      this.heads[o] += (sm - this.heads[o]) * kf;
    }
    this.spillOver.fill(0); this.drainSpill.fill(0);
    const sub = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < sub; i++) this.step(dt / sub);
    this.finish(dt);
    if (physics.deckWater) Object.assign(physics.deckWater, this.cm);
  }
}
