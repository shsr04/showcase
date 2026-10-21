#!/usr/bin/env node
'use strict';
// Note: no-browser "grid walk" over the ring's walkable geometry. Usage: node scripts/guided-arch-walk-check.cjs [--json]. Exit 0 = all PASS, 1 = any FAIL.
// Note: the real 20-structure/30-ring modules run headless (scripts/lib/ring-headless.cjs); ground = the real 'ring-deck' / 'ring-home-core' providers, obstacles = the real H.phys hash.
// Note: occupancy fields are lazy 0.2 m tiles (fine) and 1.0 m tiles (coarse, conservative); routes are A* over (cell, layer) nodes, layer 0 = deck, layer 1 = below-deck level.
// Warning: NOT reproduced headless: leaf motion (a closed sliding leaf is assumed passable when the measured wall aperture >= 1.0 m), plain-door head-on sensor,
//   gate membrane / jam / emergency state, dynamic robots (ring-robots wall), lifts and platforms, ops2 mezzanine floors, seat grid, terminal/console placement
//   (needs the ops runtime), ceilings and head clearance, the 3-sphere body (only the feet circle of radius 0.36 m is tested), step/slope dynamics (edge rule = |d rho| <= 0.2 m).
// Attention: tables below are data; extend FLOOR_AREAS, DOOR_WINGS, EGRESS_WINGS and ROUTES rather than the code.
const { loadRing } = require('./lib/ring-headless.cjs');

const JSON_OUT = process.argv.includes('--json');
const MAP_WING = (process.argv.find((a) => a.startsWith('--map=')) || '').slice(6); // Note: --map=<wing> prints an ASCII occupancy map of that wing (debug).
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const mutate = require('./lib/mutate.cjs');
// Note: --mutate=NAME loads a deliberately defective product tree (loadRing patch); the check must exit 1 with MUTANT-KILLED (lib/mutate.cjs contract).
const MUTANTS = {
  'jam-open': ['20-structure.js', "(st.jam ? st.amt * (w / 2 - LEAF_TRAVEL_INSET) >= H.C.PLAYER_RADIUS + JAM_PASS_MARGIN : st.amt > 0.9)", '(st.jam || st.amt > 0.9)'],
  // Note: the collider ignores the jam: leaf() reports the fully open half gap while the leaf is stuck (isOpen stays honest, the capsule would walk through a jammed leaf).
  'leaf-ignores-jam': ['20-structure.js', 'leaf: () => (gateMem[gi] && gateMem[gi].mem > 0.5 ? 0 : st.amt * (w / 2 - LEAF_TRAVEL_INSET)),', 'leaf: () => (gateMem[gi] && gateMem[gi].mem > 0.5 ? 0 : (st.jam ? 1 : st.amt) * (w / 2 - LEAF_TRAVEL_INSET)),'],
  'rib-step': ['30-ring.js', 'RIB_STEP = 6;', 'RIB_STEP = 5;'],
  'rib-drop': ['30-ring.js', "          W.ribs.at.push(s);\n          bx(mb, s, Y(hA) + dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hallH)", "          if (W.ribs.at.length === 1 && !W.ribs.skipped) { W.ribs.skipped = 1; continue; }\n          W.ribs.at.push(s);\n          bx(mb, s, Y(hA) + dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hallH)"],
  'rib-offgrid': ['30-ring.js', 's += RIB_STEP) {\n          if (dsU.some((u) => Math.abs(S(u) - s) < 2.0)) continue;\n          if (stair', 's += (s < S(hallU[0]) + 4 ? RIB_STEP + 1 : RIB_STEP)) {\n          if (dsU.some((u) => Math.abs(S(u) - s) < 2.0)) continue;\n          if (stair'],
  'arch-narrow': ['30-ring.js', 'a0 = Math.min(yh - 1, yh + 1), b0 = Math.max(yh - 1, yh + 1)', 'a0 = yh - 1, b0 = yh + 0.2'],
};
let mutantPatch = null;
if (MUTATE) {
  if (!MUTANTS[MUTATE]) mutate.unknown(MUTATE, Object.keys(MUTANTS));
  const [mf, from, to] = MUTANTS[MUTATE];
  mutantPatch = (f, src) => { if (f !== mf) return src; try { return mutate.replaceOnce(src, from, to, f); } catch (e) { mutate.broken(MUTATE, e); } };
}
const T0 = Date.now();

// ------------------------------------------------------------------ data tables
const RIB_STEP = 6;      // Note: structural rib spacing along a hall wall (m), 30-ring.js RIB_STEP.
const CFG = {
  radius: 0.36,          // player circle radius (m)
  res: 0.2,              // fine tile cell (m)
  coarseRes: 1.0,        // coarse tile cell (m), used only on deck legs far from features
  coarseInflate: 0.75,   // extra clearance of the coarse field (half cell diagonal, rounded up)
  stepRoute: 0.2,        // max |d rho| between adjacent cells on a route (stairs rise 0.175)
  stepFloorFail: 0.45,   // floor integrity fails above this adjacent step (physics STEP_UP)
  groundBand: 0.6,       // ground must lie within this of the level base (physics FALL limit)
  apertureMin: 1.0,      // door clear width (m)
  laneBlock: 0.5,        // no obstacle within this of the door line on the approach lane
  doorSide: 1.5,         // ground required this far on both sides of a door
  fineWindow: 30,        // fine grid within this of any feature (m)
  longLeg: 90,           // legs longer than this use the coarse field
  speed: 1.4,            // m/s
  coverage: 0.9,         // reachable share of free interior cells
  hallMin: 4.9,          // A30: deck hall width (m)
  hallClear: 3.8,        // A30: clear walking span across the hall (m)
};
// Note: deck wings use layer 0, below-deck levels layer 1; 'core' is the Home Core slab (not a wing).
const FLOOR_AREAS = ['ops', 'mh1', 'switch', 'pwr', 'fab', 'hull', 'spares', 'core'];
const DOOR_WINGS = ['core', 'ops', 'mh1', 'switch', 'pwr', 'fab', 'hull', 'spares'];
const EGRESS_WINGS = ['ops', 'mh1', 'switch', 'pwr', 'fab', 'hull', 'spares'];
// Note: service rooms of the repair circuit must be >= coverage reachable; other rooms need a reachable door, unreachable pockets behind racks are WARN lines.
const COVER_REQUIRED = new Set(['OPERATIONS', 'COMMS', 'FLIGHT DIRECTOR', 'SECTOR COMPUTERS', 'CONTROL ROOM 1', 'SWITCHGEAR', 'POWER CONTROL', 'FABRICATION HALL', 'RECEIVING · RFID']);
// Note: anchors are functions of X (see makeAnchors); dir: 0 = shortest way round the ring, 1 = increasing s, -1 = decreasing s.
const ROUTES = [
  { id: 'a', title: 'Home Core C-09 doorway -> hall -> portal stairs -> Ring Deck exit', stairs: ['core'], pts: [(X) => X.cabinDoor(9), (X) => X.exit('core')] },
  { id: 'b', title: 'Ring Deck exit -> gate A1 -> Operations -> OPERATIONS room', gate: [0], pts: [(X) => X.exit('core'), (X) => X.gate(0, 'in'), (X) => X.gate(0, 'out'), (X) => X.wing('ops', 'out'), (X) => X.wing('ops', 'vest'), (X) => X.wing('ops', 'hall'), (X) => X.room('ops', 'OPERATIONS', 'in')] },
  { id: 'c1', title: 'Operations -> Machine Hall 1 -> CONTROL ROOM 1', pts: [(X) => X.wing('ops', 'out'), (X) => X.wing('mh1', 'out'), (X) => X.wing('mh1', 'vest'), (X) => X.wing('mh1', 'hall'), (X) => X.room('mh1', 'CONTROL ROOM 1', 'in')] },
  { id: 'c2', title: 'Machine Hall 1 -> Switchgear & Storage -> SWITCHGEAR', pts: [(X) => X.wing('mh1', 'out'), (X) => X.wing('switch', 'out'), (X) => X.wing('switch', 'vest'), (X) => X.wing('switch', 'hall'), (X) => X.room('switch', 'SWITCHGEAR', 'in')] },
  { id: 'c3', title: 'Power Conditioning entrance -> POWER CONTROL', pts: [(X) => X.wing('pwr', 'out'), (X) => X.wing('pwr', 'vest'), (X) => X.wing('pwr', 'hall'), (X) => X.room('pwr', 'POWER CONTROL', 'in')] },
  { id: 'd1', title: 'Sector 1 side (Operations facade, past the sector gates) -> FABRICATION HALL', pts: [(X) => X.wing('ops', 'out'), (X) => X.wing('fab', 'out'), (X) => X.wing('fab', 'vest'), (X) => X.wing('fab', 'hall'), (X) => X.room('fab', 'FABRICATION HALL', 'in')] },
  { id: 'd2', title: 'Power side (Power Conditioning entrance) -> FABRICATION HALL', pts: [(X) => X.wing('pwr', 'out'), (X) => X.wing('fab', 'out'), (X) => X.wing('fab', 'vest'), (X) => X.wing('fab', 'hall'), (X) => X.room('fab', 'FABRICATION HALL', 'in')] },
  { id: 'e1', title: 'Fabrication portal stairs -> Spares Vault -> RECEIVING · RFID', stairs: ['spares'], pts: [(X) => X.exit('spares'), (X) => X.wing('spares', 'out'), (X) => X.wing('spares', 'vest'), (X) => X.wing('spares', 'hall'), (X) => X.room('spares', 'RECEIVING · RFID', 'in')] },
  { id: 'e2', title: 'RECEIVING · RFID -> Spares Vault -> Fabrication portal stairs (back)', stairs: ['spares'], pts: [(X) => X.room('spares', 'RECEIVING · RFID', 'in'), (X) => X.wing('spares', 'hall'), (X) => X.wing('spares', 'vest'), (X) => X.wing('spares', 'out'), (X) => X.exit('spares')] },
];
// Note: gate openings that must stay closed-leaf passable are measured for every gate in this list (index into C.GATE_CHUNKS).
const GATE_REPORT = [0];

// ------------------------------------------------------------------ small helpers
const results = [];
const assumptions = new Set();
function record(id, title, pass, detail = [], data = {}, warn = []) { results.push({ id, title, pass: !!pass, detail, data, warn }); }
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const f1 = (v) => (Math.round(v * 10) / 10).toString();
const f2 = (v) => v.toFixed(2);

async function main() {
  const boot = [];
  const { H } = await loadRing({ log: (m) => boot.push(m), patch: mutantPatch || undefined });
  const C = H.C, R = C.R_FLOOR, HC = C.HOME_CORE, FR = HC.floorRho, CIRC = 2 * Math.PI * R, SPORT = HC.portal.theta * R;
  const YOFF = 64, TILE = 32, STEP_UP = C.STEP_UP;
  const hash = H.phys.hashes.ring;
  const deckFn = H.phys.getGround('ring-deck'), homeFn = H.phys.getGround('ring-home-core');
  const wrapS = (s) => ((s % CIRC) + CIRC) % CIRC;
  const wrapDiff = (d) => d - CIRC * Math.round(d / CIRC);
  if (!deckFn || !homeFn) throw new Error('ground providers ring-deck / ring-home-core missing');

  // ---------------------------------------------------------------- exact obstacle tests (same maths as 08-physics applyObstacles)
  const blocksAtHeight = (it, rho) => {
    if (it.hMax < STEP_UP) return false;
    const base = it.rho0 === undefined ? R : it.rho0;
    return rho <= base + 1.0 && rho > base - it.hMax;
  };
  // Note: distance test of one item against a player centre at metric offset (ax, ay); rr = circle radius, rr 0 = "inside the solid".
  function hits(it, ax, ay, rr) {
    if (it.type === 'circle') { const m = it.r + rr, d2 = ax * ax + ay * ay; return rr > 0 ? d2 < m * m : d2 < it.r * it.r; }
    const lx = ax * it.ca + ay * it.sa, ly = -ax * it.sa + ay * it.ca;
    const px = lx - clamp(lx, -it.hw, it.hw), py = ly - clamp(ly, -it.hd, it.hd), d = Math.hypot(px, py);
    return d <= 1e-6 || (rr > 0 && d < rr);
  }
  const QBUF = new Array(4096);
  const extraItems = []; // closed door colliders that really block (aperture < apertureMin)
  function exactBlocked(s, y, rho, rr) {
    if (Math.abs(y) > C.WALK_HALF_W && rho <= R + 1) return true;
    s = wrapS(s);
    const n = hash.query(s, y, (rr + 1.5) * hash.kS, rr + 1.5, QBUF);
    for (let i = 0; i < n; i++) {
      const it = QBUF[i];
      if (!blocksAtHeight(it, rho)) continue;
      if (hits(it, wrapDiff(s - it.s) * (rho / R), y - it.y, rr)) return true;
    }
    for (const it of extraItems) if (blocksAtHeight(it, rho) && hits(it, wrapDiff(s - it.s) * (rho / R), y - it.y, rr)) return true;
    return false;
  }

  // ---------------------------------------------------------------- door apertures (leaf collider assumed passable when the wall gap is wide enough)
  const doorByRing = H.ring.doors;
  function aperture(d) {
    const alongS = d.axis === 's', rho = d.rho0 === undefined ? R : d.rho0;
    const solid = (t) => (alongS ? exactBlocked(d.s + t, d.y, rho, 0) : exactBlocked(d.s, d.y + t, rho, 0));
    const free = (sign) => {
      if (solid(0)) return 0;
      let t = 0;
      while (t < 8) { t += 0.02; if (solid(sign * t)) { let lo = t - 0.02, hi = t; for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (solid(sign * m)) hi = m; else lo = m; } return lo; } }
      return 8;
    };
    const l = free(-1), r = free(1);
    return { left: l, right: r, width: l + r, mid: (r - l) / 2 };
  }
  const doorInfo = new Map();
  for (const d of H.phys.doors) {
    if (d.zone !== 'ring') continue;
    const a = aperture(d);
    doorInfo.set(d.id, { d, a, blocks: a.width < CFG.apertureMin - 0.005 });
    if (a.width < CFG.apertureMin - 0.005) {
      extraItems.push({ type: 'box', s: wrapS(d.s), y: d.y, hw: d.hw, hd: d.hd, ca: 1, sa: 0, hMax: d.height, rho0: d.rho0, ext: Math.hypot(d.hw, d.hd) });
    }
  }
  assumptions.add('Closed sliding-leaf colliders are ignored when the measured wall aperture >= ' + CFG.apertureMin + ' m; narrower doors keep their collider and block.');

  // ---------------------------------------------------------------- occupancy fields (lazy tiles)
  class Field {
    constructor(res, extra, layers, solid) {
      this.nx = Math.round(CIRC / res); this.res = CIRC / this.nx; this.extra = extra; this.layers = layers; this.solid = solid;
      this.rr = CFG.radius + extra; this.tiles = new Map(); this.cells = 0;
    }
    ix(s) { return Math.floor(s / this.res); }
    iy(y) { return Math.floor((y + YOFF) / this.res); }
    sOf(ix) { return (ix + 0.5) * this.res; }
    yOf(iy) { return (iy + 0.5) * this.res - YOFF; }
    tile(ix, iy) {
      const ixw = ((ix % this.nx) + this.nx) % this.nx, tx = Math.floor(ixw / TILE), ty = Math.floor(iy / TILE), key = tx * 4096 + ty;
      let t = this.tiles.get(key);
      if (!t) { t = this.build(tx, ty); this.tiles.set(key, t); }
      return t;
    }
    build(tx, ty) {
      const N = TILE * TILE, res = this.res, rr = this.rr;
      const t = { rho: [new Float32Array(N).fill(NaN), new Float32Array(N).fill(NaN)], blk: new Uint8Array(N), sol: this.solid ? new Uint8Array(N) : null };
      this.cells += N;
      const p = [0, 0, 0], cx = new Float64Array(TILE), sx = new Float64Array(TILE);
      for (let i = 0; i < TILE; i++) { const th = (tx * TILE + i + 0.5) * res / R; cx[i] = Math.cos(th); sx[i] = Math.sin(th); }
      for (let j = 0; j < TILE; j++) {
        const y = (ty * TILE + j + 0.5) * res - YOFF;
        for (let i = 0; i < TILE; i++) {
          const k = j * TILE + i;
          if (Math.abs(y) < C.DECK_HALF_W) {
            p[0] = R * cx[i]; p[1] = y; p[2] = R * sx[i];
            const g = deckFn(p);
            if (g && g.rho > 0 && Math.abs(g.rho - R) <= CFG.groundBand) t.rho[0][k] = g.rho;
            // Note: a floor more than STEP_UP above the feet (stairwell landing) is a step wall in physics, not a hole.
            else if (g && g.rho > 0 && g.rho < R - STEP_UP) { t.blk[k] |= 1; if (t.sol) t.sol[k] |= 1; }
          }
          if (this.layers > 1 && Math.abs(y) <= 24) {
            p[0] = FR * cx[i]; p[1] = y; p[2] = FR * sx[i];
            const g = homeFn(p);
            if (g && g.rho > 0) t.rho[1][k] = g.rho;
          }
          if (Math.abs(y) > C.WALK_HALF_W) t.blk[k] |= 1;
        }
      }
      // Note: obstacles of the tile = hash items near its centre plus failing door colliders.
      const tS = (tx * TILE + TILE / 2) * res, tY = (ty * TILE + TILE / 2) * res - YOFF, rad = TILE * res * 0.7072 + rr + 1.5;
      const buf = new Array(8192), n = hash.query(wrapS(tS), tY, rad * hash.kS, rad, buf);
      const items = buf.slice(0, n).concat(extraItems);
      for (const it of items) this.raster(t, tx, ty, it);
      return t;
    }
    raster(t, tx, ty, it) {
      const res = this.res, rr = this.rr, ext = (it.ext !== undefined ? it.ext : it.r) + rr + 0.1, m = ext * 1.012;
      if (it.hMax < STEP_UP) return;
      const tS0 = tx * TILE * res, sRel = wrapDiff(it.s - tS0);
      const i0 = Math.max(0, Math.floor((sRel - m) / res - 0.5)), i1 = Math.min(TILE - 1, Math.ceil((sRel + m) / res));
      const yb = ty * TILE * res - YOFF;
      const j0 = Math.max(0, Math.floor((it.y - m - yb) / res - 0.5)), j1 = Math.min(TILE - 1, Math.ceil((it.y + m - yb) / res));
      for (let j = j0; j <= j1; j++) {
        const ay = yb + (j + 0.5) * res - it.y;
        for (let i = i0; i <= i1; i++) {
          const k = j * TILE + i, dsx = (i + 0.5) * res - sRel;
          for (let l = 0; l < this.layers; l++) {
            const rho = t.rho[l][k];
            if (rho !== rho || !blocksAtHeight(it, rho)) continue;
            const ax = dsx * (rho / R);
            if (hits(it, ax, ay, rr)) t.blk[k] |= 1 << l;
            if (t.sol && hits(it, ax, ay, 0)) t.sol[k] |= 1 << l;
          }
        }
      }
    }
    // Note: rho of (ix, iy) on layer l, NaN when no ground.
    rho(ix, iy, l) { const t = this.tile(ix, iy), ixw = ((ix % this.nx) + this.nx) % this.nx; return t.rho[l][(iy % TILE) * TILE + (ixw % TILE)]; }
    pass(ix, iy, l) {
      const t = this.tile(ix, iy), ixw = ((ix % this.nx) + this.nx) % this.nx, k = (iy % TILE) * TILE + (ixw % TILE);
      const r = t.rho[l][k];
      return r === r && !(t.blk[k] & (1 << l));
    }
    solidAt(ix, iy, l) { const t = this.tile(ix, iy), ixw = ((ix % this.nx) + this.nx) % this.nx; return !!(t.sol[(iy % TILE) * TILE + (ixw % TILE)] & (1 << l)); }
    // Note: target layer of a step from (cx, cy, l) to the neighbour (nx, ny), -1 when none; physics rule: up <= STEP_UP, down <= groundBand.
    step(cx, cy, l, nx, ny) {
      const r0 = this.rho(cx, cy, l);
      for (let l2 = 0; l2 < this.layers; l2++) {
        if (!this.pass(nx, ny, l2)) continue;
        const dr = this.rho(nx, ny, l2) - r0; // positive = lower
        if (dr >= -CFG.stepFloorFail && dr <= CFG.groundBand) return l2;
      }
      return -1;
    }
    nearest(s, y, l, maxR) {
      const cx = this.ix(s), cy = this.iy(y), mr = Math.ceil(maxR / this.res);
      let best = null;
      for (let d = 0; d <= mr; d++) {
        for (let dx = -d; dx <= d; dx++) for (let dy = -d; dy <= d; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
          if (!this.pass(cx + dx, cy + dy, l)) continue;
          const dist = Math.hypot(dx, dy) * this.res;
          if (dist <= maxR && (!best || dist < best.d)) best = { ix: cx + dx, iy: cy + dy, l, d: dist };
        }
        if (best && d * this.res > best.d + this.res) break;
      }
      return best;
    }
  }
  const fine = new Field(CFG.res, 0, 2, true);
  const coarse = new Field(CFG.coarseRes, CFG.coarseInflate, 1, false);

  // ---------------------------------------------------------------- search: A* and flood fill over (cell, layer)
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  class Heap {
    constructor() { this.k = []; this.v = []; }
    push(key, val) {
      let i = this.k.length; this.k.push(key); this.v.push(val);
      while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= key) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
      this.k[i] = key; this.v[i] = val;
    }
    pop() {
      const top = this.v[0], lk = this.k.pop(), lv = this.v.pop(), n = this.k.length;
      if (n) {
        let i = 0;
        for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= lk) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
        this.k[i] = lk; this.v[i] = lv;
      }
      return top;
    }
    get size() { return this.k.length; }
  }
  // Note: bbox in unwrapped cell indices {x0, x1, y0, y1}; returns path [{ix, iy, l}] or null.
  function astar(f, a, b, bb) {
    const W = bb.x1 - bb.x0 + 1, Hh = bb.y1 - bb.y0 + 1, N = W * Hh * f.layers, L = f.layers;
    const id = (x, y, l) => ((y - bb.y0) * W + (x - bb.x0)) * L + l;
    const g = new Float32Array(N).fill(Infinity), par = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const hh = (x, y) => { const dx = Math.abs(x - b.ix), dy = Math.abs(y - b.iy); return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * f.res; };
    const heap = new Heap(), s0 = id(a.ix, a.iy, a.l), goal = id(b.ix, b.iy, b.l);
    g[s0] = 0; heap.push(hh(a.ix, a.iy), s0);
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === goal) break;
      const l = u % L, q = (u - l) / L, x = bb.x0 + (q % W), y = bb.y0 + Math.floor(q / W);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < bb.x0 || nx > bb.x1 || ny < bb.y0 || ny > bb.y1) continue;
        const l2 = f.step(x, y, l, nx, ny);
        if (l2 < 0) continue;
        if (dx && dy && (f.step(x, y, l, x + dx, y) < 0 || f.step(x, y, l, x, y + dy) < 0)) continue;
        const v = id(nx, ny, l2), ng = g[u] + (dx && dy ? Math.SQRT2 : 1) * f.res;
        if (ng < g[v]) { g[v] = ng; par[v] = u; heap.push(ng + hh(nx, ny), v); }
      }
    }
    if (par[goal] < 0 && goal !== s0) return null;
    const path = [];
    for (let u = goal; u >= 0; u = par[u]) { const l = u % L, q = (u - l) / L; path.push({ ix: bb.x0 + (q % W), iy: bb.y0 + Math.floor(q / W), l }); if (u === s0) break; }
    return path.reverse();
  }
  // Note: BFS flood from a seed inside bbox; returns {seen, id} (seen Uint8Array over id()).
  function flood(f, seed, bb) {
    const W = bb.x1 - bb.x0 + 1, Hh = bb.y1 - bb.y0 + 1, L = f.layers, seen = new Uint8Array(W * Hh * L);
    const id = (x, y, l) => ((y - bb.y0) * W + (x - bb.x0)) * L + l;
    const stack = [[seed.ix, seed.iy, seed.l]];
    seen[id(seed.ix, seed.iy, seed.l)] = 1;
    while (stack.length) {
      const [x, y, l] = stack.pop();
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < bb.x0 || nx > bb.x1 || ny < bb.y0 || ny > bb.y1) continue;
        const l2 = f.step(x, y, l, nx, ny);
        if (l2 < 0) continue;
        if (dx && dy && (f.step(x, y, l, x + dx, y) < 0 || f.step(x, y, l, x, y + dy) < 0)) continue;
        const v = id(nx, ny, l2);
        if (!seen[v]) { seen[v] = 1; stack.push([nx, ny, l2]); }
      }
    }
    return { seen, id };
  }
  // Note: metres of a cell path (horizontal on the level radius plus the rise).
  function pathLen(f, path) {
    let len = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], ra = f.rho(a.ix, a.iy, a.l), rb = f.rho(b.ix, b.iy, b.l), k = ((ra + rb) / 2) / R;
      len += Math.hypot((b.ix - a.ix) * f.res * k, (b.iy - a.iy) * f.res, rb - ra);
    }
    return len;
  }

  // ---------------------------------------------------------------- ring layout from H.ring
  const wingsInfo = H.ring.wings, levels = H.ring.levels;
  // Note: A30 widened every deck hall, so floor integrity, doors and egress run for all deck wings, not only the repair circuit.
  for (const k of Object.keys(wingsInfo)) if (wingsInfo[k].deck) for (const T of [FLOOR_AREAS, DOOR_WINGS, EGRESS_WINGS]) if (!T.includes(k)) T.push(k);
  function wingGeom(key) {
    if (key === 'core') {
      const q = H.ring.walk.levels.find((e) => e.label === levels.core.label), rect = { s0: q.s0, s1: q.s1, y0: q.y0, y1: q.y1 };
      return { key, W: { entryS: SPORT, hallY: 0, hA: 0, hB: 0 }, layer: 1, y0: 0, dir: 1, rooms: [], hall: Object.assign({ name: 'HOME CORE HALL', layer: 1 }, rect), vest: null, rect };
    }
    const W = wingsInfo[key];
    if (!W) throw new Error('unknown wing ' + key);
    const layer = W.deck ? 0 : 1, y0 = W.y0, dir = W.dir;
    const rooms = W.rooms.map((r) => {
      let ya, yb;
      if (r.band === 'f') { ya = y0; yb = y0 + dir * W.hA; } else if (r.band === 'b') { ya = y0 + dir * W.hB; yb = 2 * r.yc - ya; } else { ya = y0; yb = 2 * r.yc - y0; }
      const line = r.band === 'f' ? y0 + dir * W.hA : r.band === 'b' ? y0 + dir * W.hB : W.hallY;
      return { label: r.label, band: r.band, s0: r.s0, s1: r.s1, y0: Math.min(ya, yb), y1: Math.max(ya, yb), door: r.door, line, inw: r.inw, inY: r.y1, layer };
    });
    const s0 = Math.min(...rooms.map((r) => r.s0)), s1 = Math.max(...rooms.map((r) => r.s1), W.exitS === undefined ? -Infinity : W.exitS);
    const far = rooms.reduce((m, r) => { for (const y of [r.y0, r.y1]) if (Math.abs(y - y0) > Math.abs(m - y0)) m = y; return m; }, y0);
    const hall = { name: 'HALL', s0, s1, y0: Math.min(y0 + dir * W.hA, y0 + dir * W.hB), y1: Math.max(y0 + dir * W.hA, y0 + dir * W.hB), layer };
    const vest = { name: 'VESTIBULE', s0: W.entryS - 1.8, s1: W.entryS + 1.8, y0: Math.min(y0, y0 + dir * W.hA), y1: Math.max(y0, y0 + dir * W.hA), layer };
    const rect = { s0, s1, y0: Math.min(y0, far), y1: Math.max(y0, far) };
    return { key, W, layer, y0, dir, rooms, hall, vest, rect };
  }
  const geomCache = {};
  const WG = (key) => geomCache[key] || (geomCache[key] = wingGeom(key));

  // Note: anchor factories; every anchor is {s, y, l, label}; 'out' = walkway/core side of the facade door, 'in' = 1.5 m inside the room door.
  const X = {
    exit: (k) => { const L = levels[k]; return { s: L.sP - 10.5, y: L.side * 20, l: 0, label: 'Deck exit ' + k }; },
    cabinDoor: (n) => ({ s: SPORT - 28, y: 4, l: 1, label: 'C-' + String(n).padStart(2, '0') + ' doorway' }),
    gate: (gi, side) => {
      const gs = C.GATE_THETA[gi] * R, ped = [...doorInfo.values()].filter((e) => e.d.id.startsWith('structure-gate-' + gi + '-')).sort((a, b) => Math.abs(a.d.y) - Math.abs(b.d.y))[0];
      return { s: gs + (side === 'in' ? 3 : -3), y: ped.d.y + ped.a.mid, l: 0, label: 'Gate ' + C.GATE_NAMES[gi] + ' ' + side };
    },
    wing: (key, at) => {
      const g = WG(key), W = g.W;
      if (at === 'out') return { s: W.entryS, y: g.y0 - g.dir * 1.6, l: g.layer, label: key + ' facade' };
      if (at === 'vest') return { s: W.entryS, y: g.y0 + g.dir * (W.hA / 2), l: g.layer, label: key + ' vestibule' };
      return { s: W.entryS, y: W.hallY, l: g.layer, label: key + ' hall' };
    },
    room: (key, label, at) => {
      const g = WG(key), r = g.rooms.find((q) => q.label === label);
      if (!r) throw new Error('room ' + label + ' not in wing ' + key);
      if (at === 'in') return { s: r.door, y: r.inY, l: g.layer, label: label + ' (inside door)' };
      return { s: r.door, y: r.line - r.inw * 1.2, l: g.layer, label: label + ' (hall side)' };
    },
  };

  // ---------------------------------------------------------------- 1. floor integrity
  function areaRects(key) {
    if (key === 'core') {
      const q = H.ring.walk.levels.find((e) => e.label === levels.core.label);
      return { layer: 1, rects: [{ name: 'HOME CORE HALL', s0: q.s0, s1: q.s1, y0: q.y0, y1: q.y1 }] };
    }
    const g = WG(key);
    return { layer: g.layer, rects: [...g.rooms.map((r) => ({ name: r.label, s0: r.s0, s1: r.s1, y0: r.y0, y1: r.y1 })), g.hall, g.vest] };
  }
  function floorIntegrity(key) {
    const { layer, rects } = areaRects(key), holes = [], steps = [], seenCells = new Set();
    let cells = 0, solid = 0;
    for (const rc of rects) {
      const ix0 = fine.ix(rc.s0), ix1 = fine.ix(rc.s1), iy0 = fine.iy(rc.y0), iy1 = fine.iy(rc.y1);
      for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
        const s = fine.sOf(ix), y = fine.yOf(iy);
        if (s < rc.s0 || s > rc.s1 || y < rc.y0 || y > rc.y1) continue;
        const ck = ix * 100000 + iy;
        if (seenCells.has(ck)) continue;
        seenCells.add(ck);
        cells++;
        if (fine.solidAt(ix, iy, layer)) { solid++; continue; }
        const r = fine.rho(ix, iy, layer), base = layer ? FR : R;
        if (!(r === r) || Math.abs(r - base) > CFG.groundBand) { holes.push({ ix, iy, name: rc.name }); continue; }
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          if (fine.solidAt(ix + dx, iy + dy, layer)) continue;
          const r2 = fine.rho(ix + dx, iy + dy, layer);
          if (r2 === r2 && Math.abs(r2 - r) > 0.2) steps.push({ ix, iy, d: Math.abs(r2 - r), name: rc.name });
        }
      }
    }
    return { holes, steps, cells, solid, layer };
  }
  function cluster(list) {
    const set = new Map(list.map((h) => [h.ix * 100000 + h.iy, h])), out = [];
    for (const h0 of set.values()) {
      if (h0.seen) continue;
      const q = [h0]; h0.seen = true; let n = 0, ix0 = h0.ix, ix1 = h0.ix, iy0 = h0.iy, iy1 = h0.iy;
      while (q.length) {
        const h = q.pop(); n++; ix0 = Math.min(ix0, h.ix); ix1 = Math.max(ix1, h.ix); iy0 = Math.min(iy0, h.iy); iy1 = Math.max(iy1, h.iy);
        for (const [dx, dy] of DIRS) { const o = set.get((h.ix + dx) * 100000 + h.iy + dy); if (o && !o.seen) { o.seen = true; q.push(o); } }
      }
      out.push({ n, name: h0.name, s: [f1(fine.sOf(ix0)), f1(fine.sOf(ix1))], y: [f1(fine.yOf(iy0)), f1(fine.yOf(iy1))] });
    }
    return out.sort((a, b) => b.n - a.n);
  }
  for (const key of FLOOR_AREAS) {
    const r = floorIntegrity(key), hc = cluster(r.holes), big = r.steps.filter((s) => s.d > CFG.stepFloorFail);
    const det = [];
    if (hc.length) det.push('holes: ' + r.holes.length + ' cells in ' + hc.length + ' clusters; ' + hc.slice(0, 4).map((c) => c.name + ' s' + c.s.join('..') + ' y' + c.y.join('..') + ' x' + c.n).join('; '));
    if (big.length) det.push('steps > ' + CFG.stepFloorFail + ' m: ' + big.length + ' e.g. ' + cluster(big).slice(0, 3).map((c) => c.name + ' s' + c.s.join('..') + ' y' + c.y.join('..')).join('; '));
    const soft = r.steps.length - big.length;
    const softC = cluster(r.steps.filter((s) => s.d <= CFG.stepFloorFail)), warnF = softC.slice(0, 4).map((c) => 'step 0.2-' + CFG.stepFloorFail + ' m: ' + c.name + ' s' + c.s.join('..') + ' y' + c.y.join('..') + ' (' + c.n + ' edges)');
    record('floor.' + key, 'Floor integrity ' + key + ' (' + r.cells + ' cells at ' + CFG.res + ' m, ' + r.solid + ' obstacle/step-wall, soft steps ' + soft + ')', !r.holes.length && !big.length, det, { holes: r.holes.length, cells: r.cells, softSteps: soft }, warnF);
  }

  // ---------------------------------------------------------------- 2. doors of the listed wings
  function doorLabel(g, d) {
    const W = g.W, near = (s, y) => Math.hypot(wrapDiff(d.s - s), d.y - y) < 0.8;
    if (g.key === 'core') return near(SPORT - 28, 4) ? 'C-09 doorway' : near(SPORT + 54, 0) ? 'MEDICAL CENTRE door' : 'core door';
    for (const r of g.rooms) if (r.door !== null && near(r.door, r.line)) return r.label + ' door';
    if (near(W.entryS, g.y0)) return 'FACADE entrance';
    if (near(W.entryS, g.y0 + g.dir * W.hA)) return 'HALL entry';
    if (W.exitS !== undefined && near(W.exitS, W.hallY)) return 'END EXIT';
    return 'door';
  }
  for (const key of DOOR_WINGS) {
    const g = WG(key), rc = g.rect, bad = [], listed = [], warn = [];
    const mine = doorByRing.filter((d) => (g.layer ? d.base > R + 1 : d.base <= R + 1) && wrapDiff(d.s - (rc.s0 + rc.s1) / 2) >= -(rc.s1 - rc.s0) / 2 - 0.8 && wrapDiff(d.s - (rc.s0 + rc.s1) / 2) <= (rc.s1 - rc.s0) / 2 + 0.8 && d.y >= rc.y0 - 0.8 && d.y <= rc.y1 + 0.8);
    for (const d of mine) {
      const info = doorInfo.get(d.id), a = info.a, rho = g.layer ? FR : R, l = g.layer, label = doorLabel(g, d), why = [];
      if (a.width < CFG.apertureMin - 0.005 || d.w < CFG.apertureMin - 0.005) why.push('aperture ' + f2(a.width) + ' m (door w ' + f2(d.w) + ')');
      const alongS = d.axis === 's', c0 = alongS ? [d.s + a.mid, d.y] : [d.s, d.y + a.mid]; // lane centre in the opening
      const at = (t) => (alongS ? [c0[0], d.y + t] : [d.s + t, c0[1]]); // t along the passage axis
      const groundAt = (t) => { const p = at(t), ix = fine.ix(p[0]), iy = fine.iy(p[1]), r = fine.rho(ix, iy, l); return r; };
      const rc0 = groundAt(0);
      for (const sign of [-1, 1]) for (let t = 0.3; t <= CFG.doorSide + 1e-6; t += 0.3) {
        const r = groundAt(sign * t);
        if (!(r === r) || r - rc0 > CFG.groundBand || rc0 - r > CFG.stepFloorFail) { why.push('no ground ' + (sign < 0 ? '-' : '+') + f1(t) + ' m'); break; }
        if (Math.abs(r - rc0) > CFG.stepRoute) warn.push(d.id + ' ' + label + ': threshold step ' + f2(Math.abs(r - rc0)) + ' m at ' + (sign < 0 ? '-' : '+') + f1(t) + ' m');
      }
      for (const sign of [-1, 1]) for (let t = 0.1; t <= CFG.laneBlock + 1e-6; t += 0.1) {
        const p = at(sign * t);
        if (exactBlocked(p[0], p[1], rho, CFG.radius)) { why.push('lane blocked ' + (sign < 0 ? '-' : '+') + f1(t) + ' m'); break; }
      }
      listed.push(d.id);
      if (why.length) bad.push(d.id + ' ' + label + ' (s' + f1(d.s) + ' y' + f1(d.y) + '): ' + why.join(', '));
    }
    record('doors.' + key, 'Doors ' + key + ': ' + mine.length + ' doors, aperture >= ' + CFG.apertureMin + ' m, ground +-' + CFG.doorSide + ' m, free lane', !bad.length && mine.length > 0, bad.length ? bad : mine.length ? [] : ['no doors found in wing rect'], { doors: listed }, warn);
  }

  // ---------------------------------------------------------------- 3a. stairs: ground continuity along the centre line
  for (const st of H.ring.walk.stairs) {
    const lv = Object.keys(levels).find((k) => Math.abs(levels[k].sP - st.sP) < 0.01) || 's' + f1(st.sP);
    let maxStep = 0, rises = 0, gaps = 0, prev = null, lo = Infinity, hi = -Infinity, at = '';
    const p = [0, 0, 0];
    for (const yy of [st.y0 + 0.6, (st.y0 + st.y1) / 2, st.y1 - 0.6]) {
      prev = null;
      for (let s = st.s0 - 1; s <= st.s1 + 5; s += 0.05) {
        const th = s / R; p[0] = FR * Math.cos(th); p[1] = yy; p[2] = FR * Math.sin(th);
        const g = homeFn(p), gd = (() => { p[0] = R * Math.cos(th); p[2] = R * Math.sin(th); const r = deckFn(p); return r && Math.abs(r.rho - R) < 0.05 ? r.rho : NaN; })();
        const r = g ? g.rho : gd;
        if (!(r === r)) { if (s > st.s0 && s < st.s1) gaps++; prev = null; continue; }
        if (s > st.s1 && !g) break;
        if (prev !== null) { if (Math.abs(r - prev) > maxStep) { maxStep = Math.abs(r - prev); at = 's' + f1(s) + ' y' + f1(yy); } if (r < prev) rises++; }
        lo = Math.min(lo, r); hi = Math.max(hi, r); prev = r;
      }
    }
    const ok = gaps === 0 && maxStep <= CFG.stepRoute + 1e-6 && Math.abs((hi - lo) - (FR - R)) < 0.05;
    record('stairs.' + lv, 'Stair centre-line continuity ' + lv + ' (s' + f1(st.s0) + '..' + f1(st.s1) + ', y' + f1(st.y0) + '..' + f1(st.y1) + ')', ok, ok ? [] : ['max step ' + f2(maxStep) + ' m at ' + at + ', gaps ' + gaps + ', rise ' + f2(hi - lo) + ' m'], { maxStep, rise: hi - lo });
  }

  // ---------------------------------------------------------------- 3. routes
  const featurePts = [];
  for (const [gi, gs] of C.GATE_THETA.entries()) for (const e of doorInfo.values()) if (e.d.id.startsWith('structure-gate-' + gi + '-')) featurePts.push({ s: gs * R, y: e.d.y });
  for (const k of Object.keys(levels)) featurePts.push({ s: levels[k].sP - 10.5, y: levels[k].side * 20 });
  for (const k of new Set([...EGRESS_WINGS, ...DOOR_WINGS])) { const g = WG(k); if (g.layer === 0) featurePts.push({ s: g.W.entryS, y: g.y0 }); }
  const dist2 = (a, b) => Math.hypot(wrapDiff(a.s - b.s), a.y - b.y);
  const unwrapNear = (s, ref, dir) => { let k = Math.round((ref - s) / CIRC); let u = s + k * CIRC; if (dir > 0 && u < ref) u += CIRC; if (dir < 0 && u > ref) u -= CIRC; return u; };

  function bboxOf(f, pts, padS, padY) {
    let sMin = Infinity, sMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (const p of pts) { sMin = Math.min(sMin, p.s); sMax = Math.max(sMax, p.s); yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y); }
    return { x0: f.ix(sMin - padS), x1: f.ix(sMax + padS), y0: Math.max(0, f.iy(Math.max(-C.DECK_HALF_W + 0.5, yMin - padY))), y1: f.iy(Math.min(C.DECK_HALF_W - 0.5, yMax + padY)) };
  }
  // Note: failure diagnostics: extent of what the start can reach inside bb and the closest reached cell to the goal.
  function reachNote(A, B, bb) {
    const fl = flood(fine, A, bb), W = bb.x1 - bb.x0 + 1;
    let n = 0, best = Infinity, bs = 0, by = 0, sMin = Infinity, sMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (let u = 0; u < fl.seen.length; u++) {
      if (!fl.seen[u]) continue;
      n++;
      const q = (u - (u % fine.layers)) / fine.layers, x = bb.x0 + (q % W), y = bb.y0 + Math.floor(q / W), d = Math.hypot(x - B.ix, y - B.iy) * fine.res;
      sMin = Math.min(sMin, fine.sOf(x)); sMax = Math.max(sMax, fine.sOf(x)); yMin = Math.min(yMin, fine.yOf(y)); yMax = Math.max(yMax, fine.yOf(y));
      if (d < best) { best = d; bs = fine.sOf(x); by = fine.yOf(y); }
    }
    return 'start reaches ' + n + ' cells s' + f1(sMin) + '..' + f1(sMax) + ' y' + f1(yMin) + '..' + f1(yMax) + ', closest to goal ' + f1(best) + ' m at s' + f1(bs) + ' y' + f1(by);
  }
  // Note: fine search between two points (metric coordinates, unwrapped s); returns {pts, len} or null.
  function fineLeg(a, b, pad = 30) {
    const A = fine.nearest(a.s, a.y, a.l, 1.0), B = fine.nearest(b.s, b.y, b.l, 1.0);
    if (!A || !B) return { err: (!A ? a.label : b.label) + ' not on free ground' };
    const bb = bboxOf(fine, [a, b], pad, pad), path = astar(fine, A, B, bb);
    if (!path) return { err: 'no path ' + (a.label || 'A') + ' -> ' + (b.label || 'B') + '; ' + reachNote(A, B, bb) };
    return { path, len: pathLen(fine, path), snap: Math.max(A.d, B.d) };
  }
  const toPt = (f, n) => ({ s: f.sOf(n.ix), y: f.yOf(n.iy), l: n.l, c: f === coarse });
  function coarseLeg(a, b) {
    const A = coarse.nearest(a.s, a.y, 0, 12), B = coarse.nearest(b.s, b.y, 0, 12);
    if (!A || !B) return { err: 'no coarse lane near ' + (!A ? a.label : b.label) };
    const bb = bboxOf(coarse, [toPt(coarse, A), toPt(coarse, B)], 15, 60), path = astar(coarse, A, B, bb);
    if (!path) return { err: 'no coarse path ' + a.label + ' -> ' + b.label };
    return { path };
  }
  // Note: a leg > longLeg runs on the coarse field and is re-done on the fine field within fineWindow of any feature or anchor.
  function solveLeg(a, b) {
    const d = Math.hypot(b.s - a.s, b.y - a.y);
    if (d <= CFG.longLeg) { const r = fineLeg(a, b); return r.err ? r : { pts: r.path.map((n) => toPt(fine, n)), len: r.len, coarseM: 0, fineM: r.len }; }
    if (a.l !== 0 || b.l !== 0) return { err: 'long leg between non-deck anchors' };
    const c = coarseLeg(a, b);
    if (c.err) return c;
    const P = c.path.map((n) => toPt(coarse, n)), near = P.map((p) => {
      const q = { s: wrapS(p.s), y: p.y };
      return featurePts.some((f) => dist2(q, f) <= CFG.fineWindow) || dist2(q, { s: wrapS(a.s), y: a.y }) <= CFG.fineWindow || dist2(q, { s: wrapS(b.s), y: b.y }) <= CFG.fineWindow;
    });
    // Note: merge near runs into windows (expand by 3 cells), the rest stays coarse.
    const win = [];
    for (let i = 0; i < P.length; i++) if (near[i]) { const j0 = Math.max(0, i - 3); let j = i; while (j + 1 < P.length && (near[j + 1] || (near[j + 2] && j + 2 < P.length))) j++; const j1 = Math.min(P.length - 1, j + 3); if (win.length && j0 <= win[win.length - 1][1]) win[win.length - 1][1] = Math.max(win[win.length - 1][1], j1); else win.push([j0, j1]); i = j; }
    const out = [], fl = { fine: 0, coarse: 0 };
    let pos = 0;
    const push = (pts, m, kind) => { out.push(...pts); fl[kind] += m; };
    const coarseLen = (i0, i1) => { let m = 0; for (let i = i0 + 1; i <= i1; i++) m += Math.hypot(P[i].s - P[i - 1].s, P[i].y - P[i - 1].y); return m; };
    for (const [j0, j1] of win.length ? win : [[0, 0]]) {
      if (j0 > pos) { push(P.slice(pos, j0 + 1), coarseLen(pos, j0), 'coarse'); }
      const wa = out.length ? { s: P[j0].s, y: P[j0].y, l: 0, label: 'window start' } : { s: a.s, y: a.y, l: 0, label: a.label };
      const last = j1 === P.length - 1, wb = last ? { s: b.s, y: b.y, l: 0, label: b.label } : { s: P[j1].s, y: P[j1].y, l: 0, label: 'window end' };
      const r = fineLeg(wa, wb, 10);
      if (r.err) return r;
      push(r.path.map((n) => toPt(fine, n)), r.len, 'fine');
      pos = j1;
    }
    if (!win.length || win[win.length - 1][1] < P.length - 1) { const r = fineLeg({ s: P[pos].s, y: P[pos].y, l: 0, label: 'tail' }, b); if (r.err) return r; push(r.path.map((n) => toPt(fine, n)), r.len, 'fine'); }
    return { pts: out, len: fl.fine + fl.coarse, coarseM: fl.coarse, fineM: fl.fine };
  }

  const gateIds = (path) => {
    const hits = [];
    for (let gi = 0; gi < C.GATE_THETA.length; gi++) {
      const gs = C.GATE_THETA[gi] * R;
      for (let i = 1; i < path.length; i++) {
        const a = wrapDiff(path[i - 1].s - gs), b = wrapDiff(path[i].s - gs);
        if (a * b <= 0 && Math.abs(a - b) < 20) {
          const y = (path[i - 1].y + path[i].y) / 2, best = [...doorInfo.values()].filter((e) => e.d.id.startsWith('structure-gate-' + gi + '-')).sort((p, q) => Math.abs(p.d.y - y) - Math.abs(q.d.y - y))[0];
          hits.push({ gate: C.GATE_NAMES[gi], door: best ? best.d.id : '?', y: f1(y), width: best ? f2(best.a.width) : '?' });
          break;
        }
      }
    }
    return hits;
  };

  // Note: replays a path with the real H.phys.groundBelow (feet = previous ground) and the exact obstacle test; returns mismatch descriptions.
  function replay(pts) {
    const bad = [], p = [0, 0, 0];
    let feet = null;
    for (const q of pts) {
      const th = q.s / R;
      if (feet === null || q.c) feet = q.c ? R : (fine.rho(fine.ix(q.s), fine.iy(q.y), q.l));
      if (!q.c) {
        p[0] = feet * Math.cos(th); p[1] = q.y; p[2] = feet * Math.sin(th);
        let g = H.phys.groundBelow(p);
        // Note: the home-core provider answers only at rho >= R + 0.05, so stepping off the deck into a stairwell is a 0.06 m fall hop; retry lower.
        if (!g && feet < R + 0.05) { p[0] = (R + 0.06) * Math.cos(th); p[2] = (R + 0.06) * Math.sin(th); g = H.phys.groundBelow(p); }
        if (!g) { bad.push('no groundBelow at s' + f1(wrapS(q.s)) + ' y' + f1(q.y)); if (bad.length > 3) break; continue; }
        if (g.rho - feet > CFG.groundBand + 1e-3 || feet - g.rho > STEP_UP + 1e-3) { bad.push('ground jump ' + f2(g.rho - feet) + ' m at s' + f1(wrapS(q.s)) + ' y' + f1(q.y)); if (bad.length > 3) break; }
        feet = g.rho;
      }
      if (exactBlocked(q.s, q.y, feet, CFG.radius - 1e-3)) { bad.push('obstacle at s' + f1(wrapS(q.s)) + ' y' + f1(q.y)); if (bad.length > 3) break; }
    }
    return bad;
  }

  const routeRows = [];
  for (const rt of ROUTES) {
    const dir = rt.dir || 0;
    let anchors;
    try { anchors = rt.pts.map((f) => f(X)); } catch (e) { record('route.' + rt.id, rt.title, false, ['anchor: ' + e.message]); continue; }
    let ref = anchors[0].s;
    anchors = anchors.map((p, i) => { const s = i ? unwrapNear(p.s, ref, dir) : p.s; ref = s; return Object.assign({}, p, { s }); });
    const pts = [], det = [];
    let len = 0, coarseM = 0, ok = true;
    for (let i = 1; i < anchors.length; i++) {
      const r = solveLeg(anchors[i - 1], anchors[i]);
      if (r.err) { ok = false; det.push('leg ' + i + ' (' + anchors[i - 1].label + ' -> ' + anchors[i].label + '): ' + r.err); break; }
      pts.push(...r.pts); len += r.len; coarseM += r.coarseM || 0;
    }
    const gates = ok ? gateIds(pts) : [];
    if (ok) { const bad = replay(pts); if (bad.length) { ok = false; det.push('physics replay: ' + bad.join('; ')); } }
    if (ok && rt.stairs) {
      let lo = Infinity, hi = -Infinity;
      for (const p of pts) { const ix = fine.ix(p.s), iy = fine.iy(p.y); if (p.l === 1) { const r = fine.rho(ix, iy, 1); if (r === r) { lo = Math.min(lo, r); hi = Math.max(hi, r); } } }
      const rise = hi - lo;
      if (rise < FR - R - 0.5) { ok = false; det.push('path did not climb the full stairs (low rho span ' + f2(rise) + ' m)'); }
    }
    if (rt.gate && ok) for (const gi of rt.gate) {
      const name = C.GATE_NAMES[gi], crossed = gates.find((g) => g.gate === name);
      if (!crossed) { ok = false; det.push('route did not cross gate ' + name); }
    }
    routeRows.push({ id: rt.id, from: anchors[0].label, to: anchors[anchors.length - 1].label, len: ok ? len : null, time: ok ? len / CFG.speed : null, coarse: coarseM, gates });
    record('route.' + rt.id, 'Route ' + rt.id + ': ' + rt.title + (ok ? ' = ' + Math.round(len) + ' m' + (gates.length ? ', gates ' + gates.map((g) => g.gate + '/' + g.door.replace('structure-gate-', '') + ' w' + g.width).join(' ') : '') : ''), ok, det, { len, gates });
  }

  // ---------------------------------------------------------------- 3 (gates): pedestrian opening of the report gates
  for (const gi of GATE_REPORT) {
    const gs = C.GATE_THETA[gi] * R, name = C.GATE_NAMES[gi], ents = [...doorInfo.values()].filter((e) => e.d.id.startsWith('structure-gate-' + gi + '-')).sort((p, q) => p.d.y - q.d.y);
    const col = hash.items.filter((it) => it.tag === 'structure-gates' && Math.abs(wrapDiff(it.s - gs)) < 1).length;
    const ped = ents.slice().sort((p, q) => Math.abs(p.d.y) - Math.abs(q.d.y))[0];
    const bad = ents.filter((e) => e.blocks).map((e) => e.d.id + ' aperture ' + f2(e.a.width));
    record('gate.' + name, 'Gate ' + name + ' openings ' + ents.map((e) => e.d.id.replace('structure-gate-', '') + '@y' + f1(e.d.y) + ' w' + f2(e.a.width)).join(', ') + '; pedestrian opening ' + ped.d.id + '; ' + col + ' wall colliders; leaf collider thickness ' + f2(ped.d.thickness) + ' m (assumed open)', !bad.length, bad, {});
  }

  // Note: ASCII map, 2x2 cells per char, s runs right, y runs down: '#' obstacle, '+' too tight for the player, '.' reached, 'o' free but unreached, ' ' no ground.
  function printMap(fl, bb, l) {
    for (let iy = bb.y0; iy <= bb.y1; iy += 2) {
      let row = '';
      for (let ix = bb.x0; ix <= bb.x1; ix += 2) {
        const r = fine.rho(ix, iy, l);
        row += !(r === r) ? ' ' : fine.solidAt(ix, iy, l) ? '#' : !fine.pass(ix, iy, l) ? '+' : fl.seen[fl.id(ix, iy, l)] ? '.' : 'o';
      }
      console.log(('y' + f1(fine.yOf(iy))).padStart(7) + ' ' + row);
    }
    console.log('        s ' + f1(fine.sOf(bb.x0)) + ' .. ' + f1(fine.sOf(bb.x1)) + ' (2 cells = ' + f2(fine.res * 2) + ' m per char)');
  }
  // ---------------------------------------------------------------- 4. egress: free interior reachable from the hallway
  for (const key of EGRESS_WINGS) {
    const g = WG(key), l = g.layer, rc = g.rect, det = [];
    const seedP = X.wing(key, 'hall'), seed = fine.nearest(seedP.s, seedP.y, l, 2);
    if (!seed) { record('egress.' + key, 'Egress ' + key, false, ['hall seed not on free ground']); continue; }
    const bb = { x0: fine.ix(rc.s0 - 2), x1: fine.ix(rc.s1 + 2), y0: fine.iy(rc.y0 - 2), y1: fine.iy(rc.y1 + 2) };
    const fl = flood(fine, seed, bb), bad = [], warns = [];
    if (MAP_WING === key) printMap(fl, bb, l);
    for (const r of g.rooms) {
      let free = 0, reach = 0;
      const lost = [];
      for (let iy = fine.iy(r.y0); iy <= fine.iy(r.y1); iy++) for (let ix = fine.ix(r.s0); ix <= fine.ix(r.s1); ix++) {
        const s = fine.sOf(ix), y = fine.yOf(iy);
        if (s < r.s0 || s > r.s1 || y < r.y0 || y > r.y1 || !fine.pass(ix, iy, l)) continue;
        free++;
        if (fl.seen[fl.id(ix, iy, l)]) reach++; else lost.push({ ix, iy, name: r.label });
      }
      const door = r.door === null ? null : fine.nearest(r.door, r.inY, l, 1), doorOk = door ? !!fl.seen[fl.id(door.ix, door.iy, door.l)] : r.door === null;
      const cov = free ? reach / free : 0;
      if (!doorOk || (cov < CFG.coverage && COVER_REQUIRED.has(r.label))) bad.push(r.label + ': ' + (doorOk ? '' : 'door-inside not reachable from hall; ') + 'reachable ' + Math.round(cov * 100) + '% of ' + free + ' free cells' + (lost.length ? '; sealed pockets ' + cluster(lost).slice(0, 3).map((c) => 's' + c.s.join('..') + ' y' + c.y.join('..') + ' x' + c.n).join(', ') : ''));
      else if (cov < CFG.coverage) warns.push(r.label + ': ' + Math.round(cov * 100) + '% of ' + free + ' free cells reachable (pockets behind racks or desks; door aisle is reachable)');
    }
    record('egress.' + key, 'Egress ' + key + ': ' + g.rooms.length + ' rooms reach the hall, >= ' + Math.round(CFG.coverage * 100) + '% of free interior reachable', !bad.length, bad, {}, warns);
  }
  assumptions.add('Consoles/terminals are not placed headless (needs ops runtime); room interiors are checked by reachable share of free cells instead of "1.15 m in front of each console".');
  assumptions.add('Plain room doors open only head-on in the game; here every door is walkable from both sides.');
  assumptions.add('Gate membranes/jams, robots, lifts and the ops2 mezzanine are not modelled; walkway legs run on a conservative 1 m field, fine 0.2 m within ' + CFG.fineWindow + ' m of gates, portals and wing facades.');
  assumptions.add('Deck -> stairwell entry is a 0.06 m fall hop in the real engine (ring-home-core answers only at rho >= R + 0.05); treated as walkable.');
  assumptions.add('Edge rule = physics: step up <= ' + CFG.stepFloorFail + ' m, drop <= ' + CFG.groundBand + ' m (steps > ' + CFG.stepRoute + ' m are WARN lines); stairs must stay <= ' + CFG.stepRoute + ' m per step; time at ' + CFG.speed + ' m/s.');

  // ---------------------------------------------------------------- 5. floor lines and decals (js/37-routes.js) lie on real ground
  {
    const R0 = H.C.R_FLOOR, bad = [], samples = (H.routes && H.routes.samples) || [];
    let n = 0;
    for (const [sv, yv, base, tread] of samples) {
      n++;
      // Note: the lower-level provider answers only at rho >= R + 0.05 (feet below the deck plane), so probes above stairs and level floors are clamped to that.
      const th = (sv / R0), pr = base <= R0 + 0.01 ? R0 - 0.3 : Math.max(base - 0.3, R0 + 0.06), p = [Math.cos(th) * pr, yv, Math.sin(th) * pr];
      const g = H.phys.groundBelow(p);
      const tol = tread ? 0.2 : 0.12;
      if (!g || Math.abs(g.rho - base) > tol) { if (bad.length < 8) bad.push('s' + f1(wrapS(sv)) + ' y' + f1(yv) + ': expected rho ' + f2(base) + ', ground ' + (g ? f2(g.rho) : 'none')); else if (bad.length === 8) bad.push('...'); }
    }
    record('lines.ground', 'Floor lines and decals: ' + n + ' sample points all on ground within 0.12 m (stair treads 0.2 m)', n > 0 && !bad.filter((b) => b !== '...').length, n ? bad : ['no samples (routes module missing)']);
  }
  // ---------------------------------------------------------------- 6. directory register (F2 addresses) carried by the ring directory board
  {
    const reg = (H.ringKit && H.ringKit.REGISTER) || [], names = reg.map((r) => r[1]), bad = [];
    const need = ['OPERATIONS CENTRE', 'COMMS', 'FLIGHT DIRECTOR', 'SECTOR COMPUTERS', 'THERMAL', 'POWER · SWITCHGEAR', 'POWER CONDITIONING', 'FABRICATION · ROBOTICS', 'SPARES VAULT', 'STORES OFFICE', 'HULL ACCESS', 'OBSERVATORY', 'SCIENCE OFFICES', 'GROW HALL A', 'WATER RECOVERY', 'LIFE SUPPORT', 'MEDICAL CENTRE', 'HAVEN A', 'HAVEN D · ALT OPS', 'GARDEN'];
    for (const n of need) if (!names.includes(n)) bad.push('missing destination ' + n);
    for (const [fn, name, addr, via] of reg) {
      if (!H.ringKit.ROUTE_COL[fn]) bad.push(name + ': unknown route colour ' + fn);
      if (!/ · |\//.test(addr)) bad.push(name + ': address not in FUNCTION · SECTOR : LEVEL / FACILITY / ROOM form: ' + addr);
      if (/DECK −2|HOME CORE LEVEL/.test(addr) && !via) bad.push(name + ': below-deck address without ENTRY VIA');
    }
    record('directory.register', 'Ring directory register: ' + reg.length + ' destinations with addresses, route colours and ENTRY VIA for below-deck rooms', !bad.length, bad);
  }
  // ---------------------------------------------------------------- 7. A30 spacious connected architecture (all deck wings): wide halls, hall ceiling, archways, wing rects
  {
    const deckKeys = Object.keys(wingsInfo).filter((k) => wingsInfo[k].deck), bad = [], warns = [], rows = [], ribRows = [], archW = [];
    for (const key of deckKeys) {
      const W = wingsInfo[key], g = WG(key), hwid = Math.abs(W.hB - W.hA);
      if (hwid < CFG.hallMin) bad.push(key + ': hall only ' + f1(hwid) + ' m wide (need >= ' + CFG.hallMin + ')');
      // Note: C-023 AC4 / E-040 = consistent style (rib spacing, archway), NOT equal ceiling height; the ceiling is a report row only.
      const rb = W.ribs;
      if (!rb || !rb.at || !rb.at.length) bad.push(key + ': hall has no wall ribs');
      else {
        if (rb.step !== RIB_STEP) bad.push(key + ': rib step ' + rb.step + ' m (style rule ' + RIB_STEP + ' m)');
        // Note: every grid position first + k*step is either a rib or explained by a door (within doorClear) or the stair span; no rib sits off the grid.
        const missing = [];
        for (let s = rb.first; s < rb.last; s += RIB_STEP) {
          const has = rb.at.some((a) => Math.abs(a - s) < 1e-6), why = rb.doors.some((u) => Math.abs(u - s) < rb.doorClear) || (rb.stair && s > rb.stair[0] && s < rb.stair[1]);
          if (!has && !why) missing.push(f1(s));
        }
        const off = rb.at.filter((a) => { const k = (a - rb.first) / RIB_STEP; return Math.abs(k - Math.round(k)) > 1e-6; });
        if (missing.length) bad.push(key + ': rib missing at s ' + missing.slice(0, 4).join(', ') + ' (no door or stair there)');
        if (off.length) bad.push(key + ': rib off the ' + RIB_STEP + ' m grid at s ' + off.slice(0, 4).map(f1).join(', '));
        ribRows.push(key + ' ribs ' + rb.at.length + ' at ' + RIB_STEP + ' m step');
      }
      // Note: clear walking span across the hall, sampled every 2 m along the hall, longest run of passable fine cells (feet circle 0.36 m).
      const hy0 = Math.min(W.y0 + W.dir * W.hA, W.y0 + W.dir * W.hB), hy1 = Math.max(W.y0 + W.dir * W.hA, W.y0 + W.dir * W.hB);
      let worst = 99, n = 0, short = 0;
      for (let sv = g.hall.s0 + 3; sv < g.hall.s1 - 3; sv += 2) {
        let run = 0, best = 0;
        for (let yv = hy0 + 0.1; yv < hy1 - 0.1; yv += fine.res) { if (fine.pass(fine.ix(sv), fine.iy(yv), 0)) { run += fine.res; if (run > best) best = run; } else run = 0; }
        n++; worst = Math.min(worst, best); if (best < CFG.hallClear) short++;
      }
      if (short > Math.ceil(n * 0.12)) bad.push(key + ': hall clear span < ' + CFG.hallClear + ' m at ' + short + ' of ' + n + ' sections (worst ' + f1(worst) + ' m)');
      else if (short) warns.push(key + ': ' + short + ' of ' + n + ' hall sections narrower than ' + CFG.hallClear + ' m (worst ' + f1(worst) + ' m; stairs/pillars)');
      // Note: leafless archways between rooms: the opening must be passable and the partition beside it solid.
      for (const r of W.rooms.filter((q) => q.arch)) {
        const yHall = r.band === 'f' ? W.y0 + W.dir * W.hA : W.y0 + W.dir * W.hB, ya = yHall + r.inw * 1.4;
        // Note: a path of at most 4.5 m between two cells 1 m either side of the partition that stays inside the two rooms (the hall wall is outside the box) proves the opening.
        const yLo = Math.min(yHall + r.inw * 0.3, yHall + r.inw * 5.2), yHi = Math.max(yHall + r.inw * 0.3, yHall + r.inw * 5.2);
        const pa = fine.nearest(r.s1 - 1.0, ya, 0, 0.6), pb = fine.nearest(r.s1 + 1.0, ya, 0, 0.6);
        let open = 0, tot = 1, plen = null;
        if (pa && pb) {
          const path = astar(fine, pa, pb, { x0: fine.ix(r.s1 - 3), x1: fine.ix(r.s1 + 3), y0: fine.iy(yLo), y1: fine.iy(yHi) });
          if (path) { plen = pathLen(fine, path); if (plen <= 4.5) open = 1; }
        }
        const wallY = yHall + r.inw * 4.0, solidBeside = !fine.pass(fine.ix(r.s1), fine.iy(wallY), 0) || !fine.pass(fine.ix(r.s1 + 0.1), fine.iy(wallY), 0);
        if (!open) bad.push(key + '/' + r.label + ': archway at s' + f1(r.s1) + ' not passable between the rooms (path ' + (plen === null ? 'none' : f1(plen) + ' m') + ')');
        // Note: archway style: clear centre span of the opening at the partition (feet circle 0.36 m, so a 2 m archway measures about 1.3 m) and its centre against the design line 1.4 inw in from the hall wall.
        {
          const colOk = (y) => fine.pass(fine.ix(r.s1), fine.iy(y), 0);
          let lo = ya, hi = ya;
          if (colOk(ya)) { while (colOk(lo - fine.res) && ya - lo < 4) lo -= fine.res; while (colOk(hi + fine.res) && hi - ya < 4) hi += fine.res; }
          const wid = colOk(ya) ? hi - lo + fine.res : 0;
          const cen = (lo + hi) / 2;
          archW.push({ id: key + '/' + r.label, wid, off: Math.abs(cen - ya) });
        }
        if (!solidBeside) warns.push(key + '/' + r.label + ': partition beside the archway is not solid at depth 4 m (' + f1(wallY) + ')');
        rows.push(key + '/' + r.label + ' arch s' + f1(r.s1) + ' room-to-room path ' + (plen === null ? 'none' : f1(plen) + ' m'));
      }
      rows.push(key + ' hall ' + f1(hwid) + ' m, ceiling ' + f1(W.hallH) + ' m (reported, not asserted), worst clear span ' + f1(worst) + ' m');
    }
    if (archW.length) {
      const ws = archW.map((a) => a.wid), mean = ws.reduce((x, y) => x + y, 0) / ws.length;
      for (const a of archW) {
        if (a.wid < 1.0 || a.wid > 1.7) bad.push(a.id + ': archway clear span ' + f2(a.wid) + ' m (style: 2 m archway, 1.0-1.7 m for the feet circle)');
        else if (Math.abs(a.wid - mean) > 0.3) bad.push(a.id + ': archway span ' + f2(a.wid) + ' m differs from the ' + archW.length + '-archway mean ' + f2(mean) + ' m by more than 0.3 m');
        if (a.off > 0.4) bad.push(a.id + ': archway centre ' + f2(a.off) + ' m off the style line (1.4 inw from the hall wall)');
      }
      rows.push('archways ' + archW.length + ': span ' + f2(Math.min(...ws)) + '..' + f2(Math.max(...ws)) + ' m, max centre offset ' + f2(Math.max(...archW.map((a) => a.off))) + ' m');
    }
    rows.push(...ribRows);
    // Note: deck wing rectangles must not overlap each other nor leave the walkable deck.
    const rects = deckKeys.map((k) => [k, WG(k).rect]);
    for (let i = 0; i < rects.length; i++) {
      const [ka, a] = rects[i];
      if (Math.max(Math.abs(a.y0), Math.abs(a.y1)) > C.DECK_HALF_W - 6) bad.push(ka + ': back wall at |y| ' + f1(Math.max(Math.abs(a.y0), Math.abs(a.y1))) + ' too near the deck edge');
      for (let j = i + 1; j < rects.length; j++) {
        const [kb, b] = rects[j];
        if (wrapDiff(a.s0 - b.s0) < 0 ? wrapDiff(b.s0 - a.s1) < 0 : wrapDiff(a.s0 - b.s1) < 0) if (a.y0 < b.y1 && b.y0 < a.y1) bad.push(ka + ' overlaps ' + kb);
      }
    }
    record('a30.architecture', 'A30: ' + deckKeys.length + ' deck wings with halls >= ' + CFG.hallMin + ' m, clear span >= ' + CFG.hallClear + ' m, rib spacing and archway style (no equal-height claim), archways passable, wing rects disjoint', !bad.length, bad, { rows }, warns);
  }
  // ---------------------------------------------------------------- 8. jammed gate leaf: planners (isOpen) must agree with the real leaf collider (RC16-shaders-4)
  {
    const gates = H.structure.gateDoors, bad = [], rows = [];
    const byId = new Map(H.phys.doors.map((d) => [d.id, d]));
    // Note: the real collider is two boxes from the half gap g to the door edge (08-physics leaf branch); a capsule of radius CFG.radius passes the centre line iff g >= radius.
    const AMTS = [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 0.95, 1];
    for (const st of gates) {
      const d = byId.get(st.id);
      if (!d) { bad.push(st.id + ': no door record'); continue; }
      const keep = { jam: st.jam, amt: st.amt, mem: H.structure.gateMem[st.gi] && H.structure.gateMem[st.gi].mem };
      let wrongOpen = 0, wrongClosed = 0, healthyBad = 0;
      for (const jam of [true, false]) for (const amt of AMTS) {
        st.jam = jam; st.amt = amt;
        const g = Number(d.leaf()), passes = g >= CFG.radius, open = !!d.isOpen();
        if (open && !passes) { wrongOpen++; if (bad.length < 8) bad.push(st.id + (jam ? ' jammed' : ' healthy') + ' at amt ' + amt + ': isOpen true but half gap ' + f2(g) + ' m < capsule radius ' + CFG.radius); }
        // Note: the planner may be conservative only inside the band where the capsule just fits (margin 0.1 m).
        if (!open && g >= CFG.radius + 0.1 && jam) { wrongClosed++; if (bad.length < 8) bad.push(st.id + ' jammed at amt ' + amt + ': isOpen false but half gap ' + f2(g) + ' m clears the capsule'); }
        if (!jam && amt > 0.9 && !open) healthyBad++;
        if (!jam && amt <= 0.05 && open) healthyBad++;
      }
      if (healthyBad) bad.push(st.id + ': healthy leaf open/closed reading changed (' + healthyBad + ' cases)');
      if (st.gi === 0) rows.push(st.id + ' w ' + f1(st.w) + ' m: jammed amt 0.1 half gap ' + f2((st.jam = true, st.amt = 0.1, d.leaf())) + ' m isOpen ' + (!!d.isOpen()) + '; amt 0.6 half gap ' + f2((st.amt = 0.6, d.leaf())) + ' m isOpen ' + (!!d.isOpen()));
      st.jam = keep.jam; st.amt = keep.amt;
    }
    if (!gates.length) bad.push('no gate doors');
    record('gate.jam', 'Jammed gate leaf: isOpen agrees with the leaf collider aperture at every stop position (' + gates.length + ' doors x ' + AMTS.length + ' positions)', !bad.length, bad, { rows });
  }
  // Note: 9: jammed gate leaf WALK: planner path and real capsule through the main pedestrian leaf of gate A1 (RC17 open item, Thread 017 review-correctness 726-727)
  // Note: evidence class: Simulation verified (planner = lib/walkgrid.cjs World.plan with door leaves solid via isOpen; capsule = the real 08-physics H.phys.update leaf-box collider headless), not a fresh-player walk.
  // Warning: ring wall providers are not captured by loadRing (empty _walls map); the plan sees hash colliders and door records only; the ops plant and structure.update are not run, so the forced jam position is held.
  {
    const bad = [], rows = [];
    const st = H.structure.gateDoors.find((x) => x.gi === 0 && x.w > 6);
    const d = st && H.phys.doors.find((x) => x.id === st.id);
    if (!st || !d) bad.push('gate A1 main pedestrian leaf (gi 0, w > 6 m) not found');
    else {
      const { World } = require('./lib/walkgrid.cjs');
      const Rr = H.C.R_FLOOR, P = H.player, PR = H.C.PLAYER_RADIUS, sG = st.s, wk = new World(null, H, null, null, null);
      H.app.started = true; H.app.ready = true; H.app.paused = false; H.camera.mode = 'walk';
      H.input.poll = () => {}; H.input.consumeLook = (o) => { o[0] = 0; o[1] = 0; }; H.input.enabled = false;
      H.phys._walls = H.phys._walls || new Map();
      const keep = { jam: st.jam, amt: st.amt };
      // Note: planner: A* through the leaf lane only (y band inside the leaf span, so the side leaves are no detour), leaves solid when isOpen is false.
      const plan = () => wk.plan({ s: sG - 6, y: st.yc, rho: Rr }, { s: sG + 6, y: st.yc, rho: Rr }, { closedDoors: true, yBand: [st.yc - st.w / 2 + 0.5, st.yc + st.w / 2 - 0.5], maxExpand: 400000 });
      // Note: capsule: the real player at constant forward input along +s on the leaf centre line; crossed = past the leaf by 2 m, else the stop position.
      const capsule = () => {
        P.teleport(H.geo.cyl((sG - 4) / Rr, st.yc, Rr), null); P.setLook(0, 0);
        H.input.move[0] = 0; H.input.move[1] = 0;
        for (let i = 0; i < 40; i++) H.phys.update(1 / 60);
        H.input.move[1] = 1;
        let ds = -4, still = 0, last = ds;
        for (let f = 0; f < 60 * 14; f++) {
          H.phys.update(1 / 60);
          ds = H.geo.toCyl(P.pos).theta * Rr - sG;
          if (ds > 2) break;
          if (f % 30 === 29) { still = Math.abs(ds - last) < 0.05 ? still + 1 : 0; last = ds; if (still >= 2) break; }
        }
        H.input.move[1] = 0;
        return { crossed: ds > 2, ds, yOff: H.geo.toCyl(P.pos).y - st.yc };
      };
      // Note: expectations follow the physical gap rule: clear (>= radius + 0.25 m) crosses and plans; gap < radius stops and has no plan; the gap between is only checked for planner-implies-capsule.
      const CASES = [
        { name: 'healthy open', jam: false, amt: 1, plan: true, cross: true },
        { name: 'jam 0.6', jam: true, amt: 0.6, plan: true, cross: true },
        { name: 'jam 0.1', jam: true, amt: 0.1, plan: false, cross: null },
        { name: 'jam 0.05', jam: true, amt: 0.05, plan: false, cross: false },
      ];
      for (const c of CASES) {
        st.jam = c.jam; st.amt = c.amt;
        const g = Number(d.leaf()), open = !!d.isOpen(), pl = plan(), cap = capsule();
        // Note: a path counts only when it is local (the closed ring would allow a 1000 m detour through other gates) and not a search that hit the expansion cap.
        const planOk = !!pl.ok && pl.length < 20 && pl.doors.includes(st.id);
        if (!pl.ok && pl.expanded >= 400000) bad.push(c.name + ': planner search hit the expansion cap, no proof');
        rows.push(c.name + ': half gap ' + f2(g) + ' m isOpen ' + open + ', planner ' + (planOk ? 'path ' + f1(pl.length) + ' m' : 'no path') + ', capsule ' + (cap.crossed ? 'crossed' : 'stopped at ds ' + f2(cap.ds)) + ' (lateral ' + f2(cap.yOff) + ' m)');
        if (planOk !== c.plan) bad.push(c.name + ': planner ' + (planOk ? 'found a path' : 'found no path') + ' through the leaf, expected ' + (c.plan ? 'a path' : 'none') + ' (half gap ' + f2(g) + ' m, isOpen ' + open + ')');
        if (c.cross !== null && cap.crossed !== c.cross) bad.push(c.name + ': capsule ' + (cap.crossed ? 'crossed' : 'stopped') + ', expected ' + (c.cross ? 'cross' : 'stop at the leaf') + ' (half gap ' + f2(g) + ' m, stop ds ' + f2(cap.ds) + ')');
        if (planOk && !cap.crossed) bad.push(c.name + ': planner promises a path but the capsule stops at the leaf (ds ' + f2(cap.ds) + ')');
        if (!cap.crossed && (cap.ds < -1.2 || cap.ds > 0)) bad.push(c.name + ': capsule stopped at ds ' + f2(cap.ds) + ', not at the leaf face (about -0.75)');
      }
      st.jam = keep.jam; st.amt = keep.amt;
    }
    record('gate.jam.walk', 'Jammed gate leaf walk: planner path and real capsule cross gate A1 main leaf at jam 0.6, both blocked at jam 0.05, planner blocked at jam 0.1 (planner implies capsule)', !bad.length, bad, { rows });
    for (const r of rows) assumptions.add('gate.jam.walk ' + r);
  }
  // ---------------------------------------------------------------- report
  const failed = results.filter((r) => !r.pass);
  if (MUTATE) { if (failed.length) mutate.killed(MUTATE, failed.map((r) => r.id + ': ' + r.detail.slice(0, 2).join('; ')).join(' | ')); mutate.survived(MUTATE); }
  if (JSON_OUT) {
    process.stdout.write(JSON.stringify({ pass: !failed.length, ms: Date.now() - T0, bootErrors: boot, results, routes: routeRows, assumptions: [...assumptions] }, null, 1) + '\n');
  } else {
    for (const b of boot) console.log('BOOT  ' + b);
    for (const r of results) {
      console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.id + '  ' + r.title);
      if (!r.pass) for (const d of r.detail.slice(0, 12)) console.log('        ' + d);
      for (const w of r.warn.slice(0, 6)) console.log('        warn: ' + w);
      if (r.warn.length > 6) console.log('        warn: ... ' + (r.warn.length - 6) + ' more');
    }
    console.log('\nRoutes (grid path, ' + CFG.speed + ' m/s)');
    for (const r of routeRows) console.log('  ' + r.id.padEnd(3) + (r.len === null ? 'FAIL     ' : String(Math.round(r.len)).padStart(6) + ' m  ' + String(Math.round(r.time)).padStart(5) + ' s  ') + r.from + ' -> ' + r.to + (r.coarse ? ' (coarse ' + Math.round(r.coarse) + ' m)' : ''));
    console.log('\nAssumptions');
    for (const a of assumptions) console.log('  - ' + a);
    console.log('\n' + (failed.length ? 'FAILED ' + failed.length + ' of ' + results.length + ' assertions' : 'ALL ' + results.length + ' assertions passed') + ' in ' + ((Date.now() - T0) / 1000).toFixed(1) + ' s');
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('walk check crashed: ' + (e && e.stack || e)); process.exit(2); });
