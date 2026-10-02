// Note: headless route proofs: boots the real geometry + ops plant (lib/geometry.cjs), plans a clear path on a 0.2 m grid from the real colliders, then walks it with the real 08-physics capsule while the plant and the gate leaves run.
// Note: evidence class: Simulation verified + geometric (not a browser walkthrough, not a fresh-player result).
const { load } = require('./geometry.cjs');

const CELL = 0.2, RADIUS = 0.35, MARGIN = 0.07, HEAD = 1.8;

async function boot(options = {}) {
  const w = load(options);
  const H = w.H;
  w.evalIn('H.input.poll = () => {}; H.input.consumeLook = (o) => { o[0] = 0; o[1] = 0; }; H.input.sensitivity = 0.002; H.input.enabled = false; H.camera.forward = [0, 0, 1]; H.camera.mode = "walk";');
  // Note: wall providers are captured so the planner can ask them the same question the physics asks.
  w.evalIn('H.phys._walls = new Map(); { const aw = H.phys.addWall, rw = H.phys.removeWall; H.phys.addWall = (id, fn) => { H.phys._walls.set(id, fn); return aw(id, fn); }; H.phys.removeWall = (id) => { H.phys._walls.delete(id); return rw(id); }; }');
  const ctx = { gl: null, Q: H.Q, progress() {}, headless: true };
  H.app.started = true; H.app.ready = true; H.app.paused = false;
  const phys = H.modules.filter((m) => !m.headless).sort((a, b) => a.order - b.order);
  const ops = H.modules.filter((m) => m.headless).sort((a, b) => a.order - b.order);
  for (const m of phys) if (m.init) await m.init(ctx);
  for (const m of ops) if (m.init) await m.init(ctx);
  for (const m of ops) if (m.lateInit) await m.lateInit(ctx);
  for (const m of phys) if (m.lateInit && m.name !== 'screens') await m.lateInit(ctx);
  const O = H.ops;
  // Note: same settle as the worker 'jump': fresh world -299 -> 2 with saving held.
  if (options.settle !== false) {
    if (O.save) O.save.hold = true;
    try { O.advance(301, Math.ceil(301 / O.clock.DT) + 2); } finally { if (O.save) O.save.hold = false; }
  }
  const geom = H.modules.find((m) => m.name === 'structure'), ring = H.modules.find((m) => m.name === 'ring');
  return new World(w, H, O, geom, ring);
}

class World {
  constructor(w, H, O, structure, ring) {
    this.w = w; this.H = H; this.O = O; this.structure = structure; this.ring = ring;
    this.R = H.C.R_FLOOR; this.CIRC = 2 * Math.PI * this.R;
    this.G = H.phys.queryGroundRaw;
    this.gout = {};
    this.errorsBefore = H.errors.length;
    // Note: render-side lift modules (61-level-lifts.js) pose cabs and doors in update(); they run each frame like the ring and the structure.
    this.liftMods = H.modules.filter((m) => !m.headless && typeof m.update === 'function' && /lift/i.test(m.name));
  }
  wrap(d) { const L = this.CIRC; return ((((d + L / 2) % L) + L) % L) - L / 2; }
  pos(s, y, rho) { return this.H.geo.cyl(s / this.R, y, rho); }
  cur() { const c = this.H.geo.toCyl(this.H.player.pos); return { s: c.theta * this.R, y: c.y, rho: c.rho }; }
  // Note: ground under (s, y) for feet at rho: null when nothing walkable or the head would hit a ceiling.
  ground(s, y, rho) {
    const g = this.H.phys.groundBelow(this.pos(s, y, rho));
    if (!g) return null;
    if (g.rho - rho > 0.6) return null;
    if (g.ceilingRho !== undefined && g.rho - g.ceilingRho < HEAD) return null;
    return { rho: g.rho, id: g.id };
  }
  blockedByColliders(s, y, rho, withDoors) {
    const H = this.H, h = H.phys.hashes.ring, rad = RADIUS + MARGIN;
    const near = this._near || (this._near = new Array(1024));
    const n = h.query(s, y, rad * (h.R / Math.max(rho, 1)) + 0.5, rad + 1, near);
    for (let i = 0; i < n; i++) {
      const it = near[i];
      if (it.hMax < H.C.STEP_UP) continue;
      const base = it.rho0 === undefined ? H.C.R_FLOOR : it.rho0;
      if (!(rho <= base + 1.0 && rho > base - it.hMax)) continue;
      const ax = this.wrap(s - it.s), ay = y - it.y;
      if (it.type === 'circle') { if (Math.hypot(ax, ay) < it.r + rad) return it; continue; }
      const lx = ax * it.ca + ay * it.sa, ly = -ax * it.sa + ay * it.ca;
      const cx = Math.max(-it.hw, Math.min(it.hw, lx)), cy = Math.max(-it.hd, Math.min(it.hd, ly));
      if (Math.hypot(lx - cx, ly - cy) < rad) return it;
    }
    if (withDoors || this.solidGates) {
      for (const d of H.phys.doors) {
        if (d.zone !== 'ring') continue;
        // Note: solidGates (gate indices) makes those gate leaf colliders solid for planning even when open, e.g. a sector whose leaves lost power.
        const forced = !!this.solidGates && /^structure-gate-(\d+)-/.test(d.id) && this.solidGates.includes(+/^structure-gate-(\d+)-/.exec(d.id)[1]);
        if (!withDoors && !forced) continue;
        const ax = this.wrap(s - d.s), ay = y - d.y;
        if (Math.abs(ax) > d.hw + rad || Math.abs(ay) > d.hd + rad) continue;
        const base = d.rho0 === undefined ? H.C.R_FLOOR : d.rho0;
        if (!(rho <= base + 1.0 && rho > base - d.height)) continue;
        let open = true; try { open = !!d.isOpen(); } catch (e) { open = true; }
        if (open && !forced) continue;
        const cx = Math.max(-d.hw, Math.min(d.hw, ax)), cy = Math.max(-d.hd, Math.min(d.hd, ay));
        if (Math.hypot(ax - cx, ay - cy) < rad) return d;
      }
    }
    return null;
  }
  blockedByWalls(s, y, rho) {
    const H = this.H, p = this.pos(s, y, rho);
    for (const [id, fn] of H.phys._walls) {
      let r; try { r = fn(p, RADIUS, H.player); } catch (e) { r = null; }
      if (r && Math.hypot(r[0], r[1], r[2]) > 0.02) return id;
    }
    return null;
  }
  // Note: doors whose collider box (grown by the capsule radius) holds the point.
  doorsAt(s, y, rho, grow = 0.1) {
    const H = this.H, out = [];
    for (const d of H.phys.doors) {
      if (d.zone !== 'ring') continue;
      const ax = this.wrap(s - d.s), ay = y - d.y;
      if (Math.abs(ax) > d.hw + RADIUS + grow || Math.abs(ay) > d.hd + RADIUS + grow) continue;
      const base = d.rho0 === undefined ? H.C.R_FLOOR : d.rho0;
      if (!(rho <= base + 1.0 && rho > base - d.height)) continue;
      out.push(d.id);
    }
    return out;
  }
  // Note: planning treats every automatic door as passable (its dynamic opening is proven separately); `closedDoors` makes them solid.
  free(s, y, rho, closedDoors) {
    const g = this.ground(s, y, rho);
    if (!g) return null;
    if (this.blockedByColliders(s, y, g.rho, !!closedDoors)) return null;
    if (this.blockedByWalls(s, y, g.rho)) return null;
    return g;
  }
  // Note: places the real player at a point (fixture start of a leg only; the walk itself is ordinary movement).
  place(p, yaw = 0) {
    const H = this.H;
    H.player.teleport(this.pos(p.s, p.y, p.rho), null);
    H.player.setLook(yaw, 0);
    for (let i = 0; i < 30; i++) this.frame(1 / 60, false);
  }
  // Note: one frame of the whole world in the app's order: physics (door-near events), gate leaves from the plant, building doors, then the plant itself.
  frame(dt, forward) {
    const H = this.H;
    H.input.move[0] = 0; H.input.move[1] = forward ? 1 : 0;
    H.phys.update(dt);
    this.structure.update(dt);
    this.ring.update(dt);
    for (const m of this.liftMods) m.update(dt);
    this.O.advance(dt, 16);
  }
  // Note: steers the real capsule along the planned points at the normal 2.4 m/s; records every door crossing and stalls.
  walk(points, o = {}) {
    const H = this.H, O = this.O, P = H.player;
    const res = { frames: 0, ok: false, stalls: [], doors: new Map(), falls: 0, t0: O.clock.t };
    const near = new Map();
    const offN = H.events.on('door-near', (e) => { near.set(e.id, res.frames); const d = this.doorRec(res, e.id); if (d.tNear === undefined) d.tNear = res.frames; });
    const offF = H.events.on('door-far', (e) => { });
    let i = 0, lastPos = this.cur(), lastCheck = 0;
    const maxFrames = (o.maxSec || 4000) * 60;
    // Note: laneEnd = index of the last path point inside the lateral lane (o.lateral.y +- 1.5 m); later points leave the lane, so no lateral steering there.
    let laneEnd = -1;
    if (o.lateral) for (let k = 0; k < points.length; k++) if (Math.abs(points[k].y - o.lateral.y) < 1.5) laneEnd = k;
    const cs = this.cur();
    while (i < points.length && res.frames < maxFrames) {
      const c = this.cur();
      // Note: o.markRho (<= value) records the frame at which the capsule first reaches that radius, e.g. the Ring Deck from Home Core.
      if (o.markRho !== undefined && res.tMark === undefined && c.rho <= o.markRho) res.tMark = res.frames;
      // Note: progress = the nearest of the next 40 points; the steering target is the first later point at least 0.8 m away (so 0.2 m and 1 m grids steer alike).
      let bk = i, bd = Infinity;
      for (let k = i; k < Math.min(i + 40, points.length); k++) { const d = Math.hypot(this.wrap(points[k].s - c.s), points[k].y - c.y); if (d < bd) { bd = d; bk = k; } }
      i = bk;
      let j = i;
      while (j < points.length - 1 && Math.hypot(this.wrap(points[j].s - c.s), points[j].y - c.y) < 0.8) j++;
      const t = points[j];
      // Note: o.lateral = {y, dir} (default off): a capsule more than 1.5 m off its path on a belt unit (wrong direction, or more than 0.6 m off lane y) steers straight across to lane y while its path point is still in the lane, since a belt carries it backwards or along the seam while it chases the path point.
      const rows = o.lateral ? H.beltDrive.rows : null, bn = o.lateral ? H.beltDrive.at(c.s, c.y) : -1;
      const lat = bn >= 0 && bd > 1.5 && i <= laneEnd && (rows[bn].dir !== o.lateral.dir || Math.abs(c.y - o.lateral.y) > 0.6);
      const ds = lat ? 0 : this.wrap(t.s - c.s), dy = (lat ? o.lateral.y : t.y) - c.y;
      if (i >= points.length - 1 && Math.hypot(ds, dy) < (o.tol || 0.6)) { i = points.length; break; }
      P.setLook(Math.atan2(dy, ds), 0);
      this.frame(1 / 60, true);
      res.frames++;
      if (!P.grounded) { if ((res.air = (res.air || 0) + 1) > 60 && !res.fell) { res.falls++; res.fell = true; } } else { res.air = 0; res.fell = false; }
      // Note: per-frame door bookkeeping for doors within 3 m of the capsule.
      for (const d of H.phys.doors) {
        if (d.zone !== 'ring') continue;
        const dd = Math.hypot(this.wrap(c.s - d.s), c.y - d.y);
        if (dd > Math.max(d.hw, d.hd) + 3) continue;
        // Note: a door on another level (stacked rooms share s,y) is not on the capsule's path.
        const base = d.rho0 === undefined ? H.C.R_FLOOR : d.rho0;
        if (!(c.rho <= base + 1.0 && c.rho > base - d.height)) continue;
        const rec = this.doorRec(res, d.id);
        let open = true; try { open = !!d.isOpen(); } catch (e) { open = true; }
        if (open && rec.tOpen === undefined && rec.tNear !== undefined) rec.tOpen = res.frames;
        if (dd < Math.max(d.hw, d.hd) + 0.6 && rec.tPass === undefined) { rec.tPass = res.frames; rec.openAtPass = open; rec.state = this.doorState(d.id); }
        if (!open && dd < Math.max(d.hw, d.hd) + 1.2) rec.closedNearFrames = (rec.closedNearFrames || 0) + 1;
      }
      if (res.frames - lastCheck >= 120) {
        const q = this.cur();
        if (Math.hypot(this.wrap(q.s - lastPos.s), q.y - lastPos.y) < 0.4) {
          res.stalls.push({ at: { s: +q.s.toFixed(2), y: +q.y.toFixed(2), rho: +q.rho.toFixed(2) }, target: { s: +t.s.toFixed(2), y: +t.y.toFixed(2) }, gameT: +O.clock.t.toFixed(1), doors: this.nearDoors(q, 4) });
          if (res.stalls.length >= 3) break;
        }
        lastPos = q; lastCheck = res.frames;
      }
    }
    offN && offN(); offF && offF();
    res.ok = i >= points.length && !res.stalls.length && !res.falls;
    res.gameSec = +(res.frames / 60).toFixed(1);
    res.end = this.cur();
    return res;
  }
  // Note: sprint crossing of one gate leaf lane: o = {gi, y (lane), dir (+1 toward +s, -1 toward -s; default +1), belt (m/s of the powered lane belt under the walker, fed through the real H.beltDrive mirror at 4 Hz; default 0), dt (frame length), phase (s of extra plant time = tick phase), lag (s per direction: presence command out, leaf snapshot back, emulating the worker bridge), approach (m before the gate)}.
  // Note: result {passed, minSpeed (ground-frame speed), openMargin (m before the leaf collider face when the leaves cleared the lane at y; negative = capsule was already stopped), tRequest/tOpen, collisions (door-blocked events)}; the capsule is the real 08-physics body at constant sprint input and the leaf collider is the real leaf-following door record.
  sprintCross(o) {
    const H = this.H, O = this.O, P = H.player, R = this.R, gi = o.gi, th = H.C.GATE_THETA[gi], sG = th * R, dt = o.dt || 1 / 60, lag = o.lag || 0, dir = o.dir || 1, belt = o.belt || 0;
    const tag = H.C.GATE_TAGS[gi], door = H.phys.doors.find((d) => d.id === 'structure-gate-' + gi + '-1');
    const q = [], origPresence = O.atmo.presence, origGate = O.world.gate, hist = [];
    // Note: command lag: the presence message reaches the plant lag seconds later; leaf lag: the main thread reads the leaf state as it was lag seconds ago.
    let now = 0; // Note: O.clock.t is quantised to plant ticks, so lag uses its own frame clock.
    O.atmo.presence = (id, on, src) => { q.push({ t: now + lag, id, on, src }); };
    O.world.gate = (i) => { const g = origGate.call(O.world, i); if (i !== gi) return g; const want = now - lag; let h = null; for (let k = hist.length - 1; k >= 0; k--) if (hist[k].t <= want) { h = hist[k]; break; } return h ? h.g : g; };
    const snap = () => { const g = origGate.call(O.world, gi); hist.push({ t: now, g: JSON.parse(JSON.stringify(g)) }); if (hist.length > 400) hist.shift(); };
    let blocked = 0;
    const onBlocked = (e) => { if (e.id === door.id) blocked++; };
    H.events.on('door-blocked', onBlocked);
    // Note: the mirror of the plant machines reaches the physics at the snapshot rate (4 Hz); every unit runs at the given speed.
    let beltT = -1;
    const feed = () => { if (belt && now - beltT >= 0.25 - 1e-9) { beltT = now; for (const r of H.beltDrive.rows) H.beltDrive.set(r.n, belt, 0); } };
    const clearAt = () => door.leaf() >= Math.abs(o.y - door.y) + RADIUS + MARGIN;
    try {
      this.place({ s: sG - dir * (o.approach || 90), y: o.y, rho: R }, dir > 0 ? 0 : Math.PI);
      if (o.phase) O.advance(o.phase, 16);
      H.input.sprint = true;
      const res = { passed: false, minSpeed: Infinity, frames: 0, tRequest: undefined, tOpen: undefined, openMargin: undefined, speedAtGate: undefined, collisions: 0 };
      const ds0 = () => dir * this.wrap(this.cur().s - sG);
      const gs = () => Math.hypot(P.vel[0], P.vel[1], P.vel[2]);
      for (let f = 0; f < 60 * 40 / (dt * 60); f++) {
        while (q.length && q[0].t <= now + 1e-9) { const m = q.shift(); origPresence.call(O.atmo, m.id, m.on, m.src); if (m.on && res.tRequest === undefined) res.tRequest = now; }
        snap(); feed();
        this.frame(dt, true);
        now += dt;
        res.frames++;
        const ds = ds0();
        if (clearAt() && res.tOpen === undefined) { res.tOpen = now; res.openMargin = -0.75 - ds; }
        if (ds > -2 && ds < 2) res.minSpeed = Math.min(res.minSpeed, gs());
        if (ds > -0.8 && ds < -0.6 && res.speedAtGate === undefined) res.speedAtGate = gs();
        if (ds > 3) { res.passed = true; break; }
        if (ds > -2 && ds < 0 && gs() < 0.3) break;
      }
      res.end = +ds0().toFixed(2);
      res.collisions = blocked;
      return res;
    } finally {
      O.atmo.presence = origPresence; O.world.gate = origGate; H.input.sprint = false; H.events.off && H.events.off('door-blocked', onBlocked);
    }
  }
  doorRec(res, id) { let r = res.doors.get(id); if (!r) { r = {}; res.doors.set(id, r); } return r; }
  nearDoors(c, rad) {
    const out = [];
    for (const d of this.H.phys.doors) {
      if (d.zone !== 'ring') continue;
      const dd = Math.hypot(this.wrap(c.s - d.s), c.y - d.y);
      if (dd > rad + Math.max(d.hw, d.hd)) continue;
      let open = null; try { open = !!d.isOpen(); } catch (e) {}
      out.push({ id: d.id, dist: +dd.toFixed(2), open, state: this.doorState(d.id) });
    }
    return out.sort((a, b) => a.dist - b.dist).slice(0, 6);
  }
  // Note: causal state of a gate leaf collider (structure-gate-gi-di[-jam]) from the plant; ring-door-N entries are local building doors with no plant part.
  doorState(id) {
    const m = /^structure-gate-(\d+)-(\d+)/.exec(id);
    if (!m) return null;
    const gi = +m[1], di = +m[2], H = this.H, O = this.O;
    const g = O.world.gate(gi), leaf = g.doors[di], part = 'bnd.gate_' + H.C.GATE_TAGS[gi] + '_door_' + di;
    const b = O.atmo.boundary(part);
    const sd = H.structure.gateDoors.find((x) => x.gi === gi && x.di === di);
    return { gate: H.C.GATE_NAMES[gi], part, mode: leaf.mode, requested: leaf.requested, position: +leaf.position.toFixed(2), powered: leaf.powered, membrane: g.membrane, sealed: g.sealed, blocked: g.blocked, presence: b && b.position !== undefined ? !!(O.plant.S.bnd[part] || {}).presence : null, renderAmt: sd ? +sd.amt.toFixed(2) : null, jam: sd ? !!sd.jam : null };
  }

  // Note: o.pen(s, y) is an optional cost factor per step (>= 1 keeps the heuristic admissible); absent = plain distance.
  // Note: A* on the (s, y, rho) grid; returns {ok, points, doors, length} or {ok:false, reason, expanded, nearest}.
  plan(from, to, o = {}) {
    const H = this.H, c = o.cell || CELL, cap = o.maxExpand || 4e6, tol = o.tol || 0.6;
    const keyOf = (i, j, q) => (i + 2e6) * 1e9 + (j + 5000) * 100 + (q + 50);
    const rq = (rho) => Math.round((rho - H.C.R_FLOOR) * 4);
    // Note: the grid is offset by an irrational amount so cell centres never sit exactly on a provider rect edge (open-interval ground rects).
    const s0 = from.s + 0.01371, y0 = from.y + 0.00713;
    const toI = (s) => Math.round(this.wrap(s - s0) / c), toJ = (y) => Math.round((y - y0) / c);
    const goalI = toI(to.s), goalJ = toJ(to.y);
    const g0 = this.free(from.s, from.y, from.rho, o.closedDoors);
    if (!g0) return { ok: false, reason: 'start blocked', expanded: 0 };
    const open = new MinHeap(), best = new Map(), parent = new Map(), cellInfo = new Map();
    const h = (i, j) => { const dx = Math.abs(i - goalI), dy = Math.abs(j - goalJ); return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * c; };
    const k0 = keyOf(0, 0, rq(g0.rho));
    best.set(k0, 0); cellInfo.set(k0, { i: 0, j: 0, rho: g0.rho }); open.push(h(0, 0), k0);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let expanded = 0, goalKey = null, nearest = { d: Infinity };
    const freeAt = new Map();
    // Note: a short drop (<= 0.25 m) is allowed, as the player falls onto the first stair when stepping off the deck edge into a descent pit.
    const fa = (i, j, rho) => { const q = rq(rho), k = keyOf(i, j, q); if (freeAt.has(k)) return freeAt.get(k); let r = this.free(s0 + i * c, y0 + j * c, rho, o.closedDoors); for (const dr of [0.1, 0.25]) if (!r) r = this.free(s0 + i * c, y0 + j * c, rho + dr, o.closedDoors); freeAt.set(k, r); return r; };
    while (open.size) {
      const k = open.pop();
      const info = cellInfo.get(k), gc = best.get(k);
      if (info.done) continue;
      info.done = true;
      expanded++;
      const dh = Math.hypot(info.i - goalI, info.j - goalJ) * c;
      if (dh < nearest.d) nearest = { d: dh, i: info.i, j: info.j, rho: info.rho };
      if (dh <= tol && (o.goalRho === undefined || Math.abs(info.rho - o.goalRho) < 0.3)) { goalKey = k; break; }
      if (expanded > cap) break;
      for (const [di, dj] of dirs) {
        const i2 = info.i + di, j2 = info.j + dj;
        if (o.yBand && (y0 + j2 * c < o.yBand[0] || y0 + j2 * c > o.yBand[1])) continue;
        const g2 = fa(i2, j2, info.rho);
        if (!g2) continue;
        // Note: step limits: up to STEP_UP at once, gentle slopes only (0.45 m per 0.2 m cell is a stair edge, not a wall).
        if (info.rho - g2.rho > H.C.STEP_UP + 1e-6 || g2.rho - info.rho > 0.6) continue;
        if (di && dj && (!fa(info.i + di, info.j, info.rho) || !fa(info.i, info.j + dj, info.rho))) continue;
        const k2 = keyOf(i2, j2, rq(g2.rho)), cost = gc + (di && dj ? 1.414 : 1) * c * (o.pen ? o.pen(s0 + i2 * c, y0 + j2 * c) : 1);
        if (best.has(k2) && best.get(k2) <= cost) continue;
        best.set(k2, cost); parent.set(k2, k); cellInfo.set(k2, { i: i2, j: j2, rho: g2.rho });
        open.push(cost + h(i2, j2), k2);
      }
    }
    if (goalKey === null) return { ok: false, reason: 'no path', expanded, nearest: { s: s0 + nearest.i * c, y: y0 + nearest.j * c, dist: +nearest.d.toFixed(2) } };
    const pts = [];
    for (let k = goalKey; k !== undefined; k = parent.get(k)) { const f = cellInfo.get(k); pts.push({ s: s0 + f.i * c, y: y0 + f.j * c, rho: f.rho }); }
    pts.reverse();
    const doors = [];
    let lastD = null;
    for (const p of pts) { for (const id of this.doorsAt(p.s, p.y, p.rho, 0.0)) if (id !== lastD && !doors.includes(id)) { doors.push(id); } }
    return { ok: true, points: pts, doors, length: best.get(goalKey), expanded };
  }
}

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(p, v) { const a = this.a; a.push([p, v]); let i = a.length - 1; while (i > 0) { const q = (i - 1) >> 1; if (a[q][0] <= a[i][0]) break; [a[q], a[i]] = [a[i], a[q]]; i = q; } }
  pop() { const a = this.a, top = a[0][1], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
}

module.exports = { boot, World, CELL, RADIUS };
