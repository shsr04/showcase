'use strict';
/* ==== 08-physics.js ==== */
window.__halcyonFile = "08-physics.js";
{ try {
// Note: fixed-step spin-gravity physics: capsule player, ground providers, obstacles, walls, platforms, interaction.
H.phys = (() => {
  const C = H.C, M = H.M, v3 = H.v3;
  const DT = 1 / 120;
  const W = C.OMEGA;
  const grounds = [];
  const walls = [];
  const stepHooks = [];
  const floorDrives = [];

  class ObstacleHash {
    // Note: rhoMin is the smallest ground rho in the zone; metric extents are widened by R / rhoMin when converted to s-units.
    constructor(R, yMax, cell, rhoMin) {
      this.R = R;
      this.kS = R / rhoMin;
      this.circ = C.TAU * R;
      this.nS = Math.max(1, Math.round(this.circ / cell));
      this.cs = this.circ / this.nS;
      this.cy = cell;
      this.yMax = yMax;
      this.nY = Math.ceil((2 * yMax) / cell);
      this.items = [];
      this.stamp = new Uint32Array(0);
      this.stampId = 0;
      this.rebuild();
    }
    rebuild() {
      this.cells = new Array(this.nS * this.nY);
      this.stamp = new Uint32Array(this.items.length + 16);
      for (let i = 0; i < this.items.length; i++) this._insert(i);
    }
    _insert(idx) {
      const it = this.items[idx];
      const ext = it.ext, extS = ext * this.kS;
      const s0 = Math.floor((it.s - extS) / this.cs), s1 = Math.floor((it.s + extS) / this.cs);
      const y0 = M.clamp(Math.floor((it.y - ext + this.yMax) / this.cy), 0, this.nY - 1);
      const y1 = M.clamp(Math.floor((it.y + ext + this.yMax) / this.cy), 0, this.nY - 1);
      for (let si = s0; si <= Math.min(s1, s0 + this.nS - 1); si++) {
        const sw = ((si % this.nS) + this.nS) % this.nS;
        for (let yi = y0; yi <= y1; yi++) {
          const k = sw * this.nY + yi;
          (this.cells[k] || (this.cells[k] = [])).push(idx);
        }
      }
    }
    add(raw) {
      const it = Object.assign({}, raw);
      it.s = ((it.s % this.circ) + this.circ) % this.circ;
      it.theta = it.s / this.R;
      it.hMax = it.hMax === undefined ? 10 : it.hMax;
      if (it.type === 'box') {
        it.angle = it.angle || 0;
        it.ca = Math.cos(it.angle); it.sa = Math.sin(it.angle);
        it.ext = Math.hypot(it.hw, it.hd);
      } else {
        it.type = 'circle';
        it.ext = it.r;
      }
      this.items.push(it);
      if (this.stamp.length < this.items.length) {
        const ns = new Uint32Array(this.items.length * 2 + 16);
        ns.set(this.stamp);
        this.stamp = ns;
      }
      this._insert(this.items.length - 1);
      return it;
    }
    // Note: fills out[] with unique items whose cells overlap the query disc (s-units along, meters in y); returns the count.
    query(s, y, radS, radY, out) {
      this.stampId = (this.stampId + 1) >>> 0;
      if (this.stampId === 0) { this.stamp.fill(0); this.stampId = 1; }
      let n = 0;
      s = ((s % this.circ) + this.circ) % this.circ;
      const s0 = Math.floor((s - radS) / this.cs), s1 = Math.floor((s + radS) / this.cs);
      const y0 = M.clamp(Math.floor((y - radY + this.yMax) / this.cy), 0, this.nY - 1);
      const y1 = M.clamp(Math.floor((y + radY + this.yMax) / this.cy), 0, this.nY - 1);
      for (let si = s0; si <= s1; si++) {
        const sw = ((si % this.nS) + this.nS) % this.nS;
        for (let yi = y0; yi <= y1; yi++) {
          const cell = this.cells[sw * this.nY + yi];
          if (!cell) continue;
          for (let j = 0; j < cell.length; j++) {
            const idx = cell[j];
            if (this.stamp[idx] === this.stampId) continue;
            this.stamp[idx] = this.stampId;
            if (n < out.length) out[n++] = this.items[idx];
          }
        }
      }
      return n;
    }
  }

  const hashes = {
    ring: new ObstacleHash(C.R_FLOOR, 60, 8, 1600),
    garden: new ObstacleHash(C.GARDEN_RHO0, 262, 8, 230),
  };
  const doors = [];

  // Note: ground query results, copied out of provider results (providers may reuse their return objects).
  const mkG = () => ({
    found: false, rho: 0, normal: [0, 0, 0], surface: 'stone', waterRho: 0, hasWater: false, velocity: [0, 0, 0], hasVelocity: false,
    platformId: null, id: '', anyHigher: false, nearestHigher: 0, ceilingRho: 0, hasCeiling: false, attach: false, up: [0, 1, 0], hasUp: false, frame: new Float32Array(16), hasFrame: false,
  });
  const G = mkG(), GL = mkG();
  function copyResult(out, r, id, p) {
    out.found = true;
    out.rho = r.rho;
    out.id = id;
    if (r.normal) v3.copy(out.normal, r.normal); else H.geo.up(p, out.normal);
    out.surface = r.surface || 'stone';
    out.hasWater = r.waterRho !== undefined && r.waterRho !== null;
    out.waterRho = out.hasWater ? r.waterRho : 0;
    out.hasVelocity = !!r.velocity;
    if (r.velocity) v3.copy(out.velocity, r.velocity); else v3.set(out.velocity, 0, 0, 0);
    out.platformId = r.platformId === undefined ? null : r.platformId;
    out.hasCeiling = r.ceilingRho !== undefined && r.ceilingRho !== null;
    out.ceilingRho = out.hasCeiling ? r.ceilingRho : 0;
    out.attach = !!r.attach && !!r.frame && out.platformId !== null;
    out.hasFrame = !!r.frame;
    if (r.frame) out.frame.set(r.frame);
    out.hasUp = !!r.up;
    if (r.up) v3.normalize(out.up, r.up);
  }
  // Note: smallest rho >= feetRho - STEP_UP wins; with attachId, an attach result of that platform wins outright.
  function queryGround(p, feetRho, out, attachId) {
    out.found = false;
    out.anyHigher = false;
    out.nearestHigher = -Infinity;
    let best = Infinity;
    for (let i = 0; i < grounds.length; i++) {
      let r;
      try { r = grounds[i].fn(p); } catch (e) { H.error('ground provider ' + grounds[i].id, e); continue; }
      if (!r || !(r.rho > 0)) continue;
      if (attachId !== undefined && attachId !== null && r.attach && r.platformId === attachId && r.frame) {
        copyResult(out, r, grounds[i].id, p);
        best = -Infinity;
        continue;
      }
      if (r.rho >= feetRho - C.STEP_UP) {
        if (r.rho < best) { best = r.rho; copyResult(out, r, grounds[i].id, p); }
      } else {
        out.anyHigher = true;
        if (r.rho > out.nearestHigher) out.nearestHigher = r.rho;
      }
    }
    return out;
  }

  const api = {
    DT,
    hashes,
    doors,
    addGround(id, fn) {
      if (typeof fn !== 'function') { H.error('phys.addGround: fn required for ' + id); return; }
      api.removeGround(id);
      grounds.push({ id, fn });
    },
    removeGround(id) { const i = grounds.findIndex((g) => g.id === id); if (i >= 0) grounds.splice(i, 1); },
    groundIds: () => grounds.map((g) => g.id),
    getGround: (id) => { const g = grounds.find((q) => q.id === id); return g ? g.fn : null; },
    addWall(id, fn) {
      if (typeof fn !== 'function') { H.error('phys.addWall: fn required for ' + id); return; }
      api.removeWall(id);
      walls.push({ id, fn });
    },
    removeWall(id) { const i = walls.findIndex((g) => g.id === id); if (i >= 0) walls.splice(i, 1); },
    wallIds: () => walls.map((g) => g.id),
    // Note: fn(DT) runs before every fixed substep, so moving platforms advance in lockstep with the player.
    addStepHook(id, fn) {
      if (typeof fn !== 'function') { H.error('phys.addStepHook: fn required for ' + id); return; }
      api.removeStepHook(id);
      stepHooks.push({ id, fn });
    },
    removeStepHook(id) { const i = stepHooks.findIndex((g) => g.id === id); if (i >= 0) stepHooks.splice(i, 1); },
    // Note: floor drive (belts): fn(P, groundId, groundRho, out) -> true when the floor under the feet moves; out.v = world velocity of the floor, out.ease = m/s2 limit while the drift follows it (default C.BELT.driftEase); the drift is own-motion-neutral (P.speed ignores it).
    addFloorDrive(id, fn) {
      if (typeof fn !== 'function') { H.error('phys.addFloorDrive: fn required for ' + id); return; }
      api.removeFloorDrive(id);
      floorDrives.push({ id, fn });
    },
    removeFloorDrive(id) { const i = floorDrives.findIndex((g) => g.id === id); if (i >= 0) floorDrives.splice(i, 1); },
    floorDriveIds: () => floorDrives.map((g) => g.id),
    // Note: fixed-step clock of the player physics (s); mirrors of plant machines stamp their samples with it.
    simT: 0,
    addObstacles(zone, items) {
      const h = hashes[zone];
      if (!h) { H.error('phys.addObstacles: zone must be ring or garden, got ' + zone); return 0; }
      for (const it of items) h.add(it);
      return items.length;
    },
    removeObstacles(zone, tag) {
      const h = hashes[zone];
      if (!h) return;
      h.items = h.items.filter((it) => it.tag !== tag);
      h.rebuild();
    },
    obstaclesNear(zone, s, y, r) {
      const out = [];
      const h = hashes[zone];
      if (!h) return out;
      const tmp = new Array(1024);
      const n = h.query(s, y, r * h.kS, r, tmp);
      for (let i = 0; i < n; i++) out.push(tmp[i]);
      return out;
    },
    // Note: door collider: a box that blocks while isOpen() is false; axis = direction the panel spans ('y' across the ring, 's' along it).
    // Note: leaf() (axis 'y', optional) replaces isOpen for collision: it returns the half gap in metres between two sliding leaves, so the blocked bands follow the leaves; leadTime (s) widens the presence reach by the closing speed up to maxReach (m).
    addDoor(d) {
      if (!d || !d.id || !(d.zone === 'ring' || d.zone === 'garden') || typeof d.isOpen !== 'function') { H.error('phys.addDoor: needs id, zone ring|garden and isOpen()'); return null; }
      api.removeDoor(d.id);
      const R = hashes[d.zone].R;
      const w = Math.max(0.1, d.width || 2), th = Math.max(0.1, d.thickness || 0.3);
      const o = {
        id: d.id, zone: d.zone, s: d.s, y: d.y || 0, width: w, thickness: th, height: d.height === undefined ? 3 : d.height,
        axis: d.axis === 's' ? 's' : 'y', isOpen: d.isOpen, rho0: d.rho0, nearRadius: d.nearRadius || 6, near: false, quiet: !!d.quiet,
        leaf: typeof d.leaf === 'function' ? d.leaf : null, leadTime: d.leadTime || 0, maxReach: d.maxReach || 0, reach: 0, lastHit: -Infinity,
        theta: H.M.wrapAngle(d.s / R),
      };
      o.hw = o.axis === 'y' ? th / 2 : w / 2;
      o.hd = o.axis === 'y' ? w / 2 : th / 2;
      doors.push(o);
      return o;
    },
    removeDoor(id) { const i = doors.findIndex((d) => d.id === id); if (i >= 0) doors.splice(i, 1); },
    doorIds: () => doors.map((d) => d.id),
    // Note: best ground under p using the player's rule (smallest rho >= rho(p) - STEP_UP); returns a fresh object or null.
    groundBelow(p) {
      const g = queryGround(p, Math.hypot(p[0], p[2]), mkG());
      if (!g.found) return null;
      return {
        rho: g.rho, normal: g.normal, surface: g.surface, waterRho: g.hasWater ? g.waterRho : undefined, platformId: g.platformId, id: g.id,
        ceilingRho: g.hasCeiling ? g.ceilingRho : undefined, attach: g.attach,
      };
    },
    gravityAt(p, out) { out = out || [0, 0, 0]; out[0] = W * W * p[0]; out[1] = 0; out[2] = W * W * p[2]; return out; },
    // Note: apparent gravity (g units) felt by a body at p moving with station-frame velocity v along the floor: (Omega - v_t / rho)^2 rho / G0 (spinward = -t is heavier).
    apparentG(p, v) {
      const rho = Math.hypot(p[0], p[2]);
      if (rho < 1e-6) return 0;
      const vt = v ? (-p[2] * v[0] + p[0] * v[2]) / rho : 0, w = W - vt / rho;
      return (w * w * rho) / C.G0;
    },
    defaultGardenRho: (y) => Math.sqrt(Math.max(0, C.SPHERE_INNER * C.SPHERE_INNER - y * y)) - 6,
  };

  // Note: default providers so walking works before ring/garden modules replace them.
  const ringRes = { rho: C.R_FLOOR, normal: [0, 0, 0], surface: 'stone' };
  api.addGround('ring-deck-default', (p) => {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < 1600 || rho > C.R_OUTER || Math.abs(p[1]) > C.DECK_HALF_W) return null;
    H.geo.up(p, ringRes.normal);
    return ringRes;
  });
  const gardenRes = { rho: 0, normal: [0, 0, 0], surface: 'grass' };
  api.addGround('garden-default', (p) => {
    const rho = Math.hypot(p[0], p[2]);
    const y = p[1];
    if (rho > C.SPHERE_OUTER || Math.abs(y) > 245) return null;
    const sq = Math.sqrt(C.SPHERE_INNER * C.SPHERE_INNER - y * y);
    gardenRes.rho = sq - 6;
    const up = H.geo.up(p, gardenRes.normal);
    up[1] = -y / sq;
    v3.normalize(gardenRes.normal, up);
    return gardenRes;
  });
  const wallRes = [0, 0, 0];
  api.addWall('ring-glass-default', (p) => {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < 1600 || Math.abs(p[1]) <= C.WALK_HALF_W) return null;
    wallRes[0] = 0; wallRes[2] = 0;
    wallRes[1] = Math.sign(p[1]) * C.WALK_HALF_W - p[1];
    return wallRes;
  });

  // ---------------------------------------------------------------- player
  const P = {
    pos: [0, 0, 0],
    prevPos: [0, 0, 0],
    vel: [0, 0, 0],
    relVel: [0, 0, 0],
    platVel: [0, 0, 0],
    // Note: floor-drive drift (belts): velocity of the moving floor under the feet; P.vel = relVel + platVel + drift, P.speed counts relVel only.
    drift: [0, 0, 0],
    lastPlatVel: [0, 0, 0],
    platform: null,
    attached: null,
    forward: [0, 0, 1],
    up: [-1, 0, 0],
    viewUp: [-1, 0, 0],
    prevUp: [-1, 0, 0],
    right: [0, -1, 0],
    yaw: 0,
    pitch: 0,
    grounded: false,
    surface: 'stone',
    zone: 'ring',
    inWater: false,
    waterDepth: 0,
    speed: 0,
    bobPhase: 0,
    airTime: 0,
    frozen: false,
    groundId: '',
    groundRho: 0,
    lastSafe: null,
    radius: C.PLAYER_RADIUS,
    height: C.PLAYER_HEIGHT,
    eyeHeight: C.EYE_HEIGHT,
    stepDist: 0,
    gApp: 0,
    gSpin: 0,
    floating: null,
  };
  // Note: attachment state (reused): platform id, latest frame (local -> world), feet in platform-local coordinates, floor normal.
  const ATT = { id: null, frame: new Float32Array(16), local: [0, 0, 0], up: [0, 1, 0] };
  const tA = [0, 0, 0], tB = [0, 0, 0], tC = [0, 0, 0], tUp = [0, 0, 0], tOld = [0, 0, 0], tD = [0, 0, 0], tE = [0, 0, 0], tUh = [0, 0, 0], tLead = [0, 0, 0];
  const near = new Array(512);
  const COS_MAX = Math.cos(C.MAX_SLOPE);

  P.eye = (out) => {
    out = out || [0, 0, 0];
    return v3.addScaled(out, P.pos, P.viewUp, P.eyeHeight);
  };
  P.eyeInterpolated = (alpha, out) => {
    v3.lerp(out, P.prevPos, P.pos, alpha);
    return v3.addScaled(out, out, P.viewUp, P.eyeHeight);
  };
  function setRho(p, rho) {
    const r = Math.hypot(p[0], p[2]);
    if (r < 1e-6) return;
    const k = rho / r;
    p[0] *= k; p[2] *= k;
  }
  function reorthoHeading() {
    if (P.attached !== null) v3.copy(P.up, ATT.up); else if (FL.vol) v3.copy(P.up, FL.upW); else H.geo.up(P.pos, P.up);
    const d = v3.dot(P.forward, P.up);
    v3.addScaled(P.forward, P.forward, P.up, -d);
    if (v3.len(P.forward) < 1e-6) H.geo.tangent(P.pos, P.forward);
    v3.normalize(P.forward, P.forward);
    v3.cross(P.right, P.forward, P.up);
    const t = H.geo.tangent(P.pos, tC);
    P.yaw = Math.atan2(P.forward[1], v3.dot(P.forward, t));
  }
  // Note: yaw is a right-hand rotation about local up from +t: forward = cos(yaw)*t + sin(yaw)*Y.
  P.setLook = (yaw, pitch) => {
    H.geo.dirAt(P.pos, yaw, P.forward);
    P.pitch = M.clamp(pitch, -1.54, 1.54);
    reorthoHeading();
  };
  // Note: attachId names the platform a restored rider must be found aboard even where a higher ground (the ring deck over the open shaft) would win.
  P.teleport = (pos, look, attachId) => {
    P.attached = null;
    ATT.id = null;
    if (FL.vol) endFloat(false);
    FL.snap = true;
    v3.copy(P.pos, pos);
    H.geo.up(P.pos, P.up);
    if (look) {
      const l = v3.normalize(tA, look);
      const d = v3.dot(l, P.up);
      P.pitch = M.clamp(Math.asin(M.clamp(d, -1, 1)), -1.54, 1.54);
      v3.addScaled(P.forward, l, P.up, -d);
      if (v3.len(P.forward) < 1e-4) H.geo.tangent(P.pos, P.forward);
    }
    reorthoHeading();
    v3.copy(P.viewUp, P.up);
    v3.copy(P.prevUp, P.up);
    v3.set(P.vel, 0, 0, 0);
    v3.set(P.relVel, 0, 0, 0);
    v3.set(P.platVel, 0, 0, 0);
    v3.set(P.lastPlatVel, 0, 0, 0);
    v3.set(P.drift, 0, 0, 0);
    driveLanded = false;
    P.platform = null;
    P.grounded = false;
    P.airTime = 0;
    const feetRho = Math.hypot(P.pos[0], P.pos[2]);
    const g = queryGround(P.pos, feetRho, G, attachId);
    if (g.found && g.rho - feetRho < 3) {
      setRho(P.pos, g.rho);
      P.grounded = true;
      P.surface = g.surface;
      P.groundId = g.id;
      P.groundRho = g.rho;
      P.platform = g.platformId;
      if (g.hasVelocity) v3.copy(P.platVel, g.velocity);
      if (g.attach) attach(g);
    }
    v3.copy(P.prevPos, P.pos);
    updateZone(true);
    // Note: FIX-F6: resume marks the placement of a restored run, which must not reset persisted machinery (the transfer pod).
    H.events.emit('teleport', { pos: P.pos.slice(), resume: !!api.resuming });
  };
  P.snapshot = () => {
    const cy = H.geo.toCyl(P.pos);
    return {
      pos: P.pos.slice(), vel: P.vel.slice(), yaw: P.yaw, pitch: P.pitch, up: P.up.slice(), viewUp: P.viewUp.slice(), forward: P.forward.slice(),
      grounded: P.grounded, surface: P.surface, zone: P.zone, platform: P.platform, attached: P.attached, rho: cy.rho, theta: cy.theta, y: cy.y,
      speed: P.speed, inWater: P.inWater, waterDepth: P.waterDepth, groundId: P.groundId, gApp: P.gApp, floating: P.floating,
    };
  };

  function updateZone(force) {
    v3.addScaled(tB, P.pos, P.up, 0.9);
    const z = H.zone.at(tB);
    if (z !== P.zone || force) {
      const prev = P.zone;
      P.zone = z;
      if (z !== prev) H.events.emit('zone', { zone: z, prev });
    }
  }

  // Note: vertical relevance of an obstacle or door: explicit base rho0, ring default = deck, garden = the player's ground.
  function blocksAtHeight(it, zone, rho) {
    if (it.hMax < C.STEP_UP) return false;
    let base = it.rho0;
    if (base === undefined) {
      if (zone === 'garden') return Math.max(0, P.groundRho - rho) < it.hMax;
      base = C.R_FLOOR;
    }
    return rho <= base + 1.0 && rho > base - it.hMax;
  }
  // Note: circle/box push-out in the local (along-t metres, y) plane; accumulates into acc[0..1].
  function pushBox(ax, ay, it, acc) {
    const lx = ax * it.ca + ay * it.sa, ly = -ax * it.sa + ay * it.ca;
    const cx = M.clamp(lx, -it.hw, it.hw), cy = M.clamp(ly, -it.hd, it.hd);
    const px = lx - cx, py = ly - cy;
    const d = Math.hypot(px, py);
    let ox, oy;
    if (d > 1e-6) {
      if (d >= P.radius) return;
      const k = (P.radius - d) / d;
      ox = px * k; oy = py * k;
    } else {
      const pxx = it.hw - Math.abs(lx), pyy = it.hd - Math.abs(ly);
      if (pxx < pyy) { ox = Math.sign(lx || 1) * (pxx + P.radius); oy = 0; } else { ox = 0; oy = Math.sign(ly || 1) * (pyy + P.radius); }
    }
    acc[0] += ox * it.ca - oy * it.sa;
    acc[1] += ox * it.sa + oy * it.ca;
  }
  const acc = [0, 0];
  const DOOR_BOX = { hw: 0, hd: 0, ca: 1, sa: 0, hMax: 0, rho0: undefined };
  function applyObstacles() {
    const zone = P.zone === 'garden' ? 'garden' : P.zone === 'ring' ? 'ring' : null;
    if (!zone) return;
    const h = hashes[zone];
    const rho = Math.hypot(P.pos[0], P.pos[2]);
    let th = Math.atan2(P.pos[2], P.pos[0]);
    if (th < 0) th += C.TAU;
    acc[0] = 0; acc[1] = 0;
    let hitDoor = null;
    if (h.items.length) {
      const rad = P.radius + 1;
      const n = h.query(th * h.R, P.pos[1], rad * (h.R / Math.max(rho, 1)) + 0.5, rad, near);
      for (let i = 0; i < n; i++) {
        const it = near[i];
        if (!blocksAtHeight(it, zone, rho)) continue;
        const ax = M.angleDiff(th, it.theta) * rho + acc[0];
        const ay = P.pos[1] + acc[1] - it.y;
        if (it.type === 'circle') {
          const min = it.r + P.radius;
          const d2 = ax * ax + ay * ay;
          if (d2 >= min * min) continue;
          const d = Math.sqrt(d2);
          if (d > 1e-6) { const k = (min - d) / d; acc[0] += ax * k; acc[1] += ay * k; } else acc[0] += min;
        } else pushBox(ax, ay, it, acc);
      }
    }
    for (let i = 0; i < doors.length; i++) {
      const dr = doors[i];
      if (dr.zone !== zone) continue;
      const ax = M.angleDiff(th, dr.theta) * rho + acc[0];
      const ay = P.pos[1] + acc[1] - dr.y;
      if (Math.abs(ax) > dr.hw + P.radius + 0.5 || Math.abs(ay) > dr.hd + P.radius + 0.5) continue;
      DOOR_BOX.hMax = dr.height; DOOR_BOX.rho0 = dr.rho0;
      if (!blocksAtHeight(DOOR_BOX, zone, rho)) continue;
      const a0 = acc[0], b0 = acc[1];
      if (dr.leaf) {
        // Note: leaf-following door: one box per sliding leaf, from the half gap g to the door edge.
        let g = 0;
        try { g = Number(dr.leaf()); } catch (e) { H.error('door leaf ' + dr.id, e); }
        if (!(g >= 0)) g = 0;
        if (g < dr.hd) {
          DOOR_BOX.hw = dr.hw; DOOR_BOX.hd = (dr.hd - g) / 2;
          for (let sd = -1; sd <= 1; sd += 2) pushBox(M.angleDiff(th, dr.theta) * rho + acc[0], P.pos[1] + acc[1] - dr.y - sd * (g + dr.hd) / 2, DOOR_BOX, acc);
        }
      } else {
        let open = true;
        try { open = !!dr.isOpen(); } catch (e) { H.error('door isOpen ' + dr.id, e); }
        if (open) continue;
        DOOR_BOX.hw = dr.hw; DOOR_BOX.hd = dr.hd;
        pushBox(ax, ay, DOOR_BOX, acc);
      }
      if (acc[0] !== a0 || acc[1] !== b0) hitDoor = dr;
    }
    const da = acc[0], dy = acc[1];
    if (da === 0 && dy === 0) return;
    const nth = th + da / rho;
    P.pos[0] = rho * Math.cos(nth);
    P.pos[2] = rho * Math.sin(nth);
    P.pos[1] += dy;
    const t = H.geo.tangent(P.pos, tA);
    const l = Math.hypot(da, dy);
    const nx = da / l, ny = dy / l;
    const va = v3.dot(P.relVel, t), vy = P.relVel[1];
    const into = va * nx + vy * ny;
    if (into < 0) {
      v3.addScaled(P.relVel, P.relVel, t, -into * nx);
      P.relVel[1] -= into * ny;
    }
    // Note: the drift is stopped by the same push-out (a belt cannot carry the player through an obstacle).
    const da2 = v3.dot(P.drift, t), dy2 = P.drift[1], intoD = da2 * nx + dy2 * ny;
    if (intoD < 0) {
      v3.addScaled(P.drift, P.drift, t, -intoD * nx);
      P.drift[1] -= intoD * ny;
    }
    // Note: a closed door or leaf that cancels the approach velocity raises door-blocked once per contact (0.5 s quiet), with the speed it cancelled.
    if (hitDoor && into + intoD < -0.5) {
      if (api.simT - hitDoor.lastHit > 0.5) H.events.emit('door-blocked', { id: hitDoor.id, speed: -(into + intoD) });
      hitDoor.lastHit = api.simT;
    }
  }
  // Note: door-near / door-far events, once per frame.
  function updateDoors() {
    if (!doors.length) return;
    const rho = Math.hypot(P.pos[0], P.pos[2]);
    let th = Math.atan2(P.pos[2], P.pos[0]);
    if (th < 0) th += C.TAU;
    for (let i = 0; i < doors.length; i++) {
      const dr = doors[i];
      const inZone = dr.zone === P.zone;
      DOOR_BOX.hMax = dr.height; DOOR_BOX.rho0 = dr.rho0;
      const ox = M.angleDiff(th, dr.theta) * rho, oy = P.pos[1] - dr.y, d = Math.hypot(ox, oy);
      // Note: velocity-aware reach: nearRadius plus the closing speed (ground-frame velocity toward the door) times leadTime, capped at maxReach; once near, the far edge keeps the reach that opened it plus 2 m.
      let reach = dr.nearRadius;
      if (dr.leadTime > 0 && d > 1e-6) {
        const vs = v3.dot(P.vel, H.geo.tangent(P.pos, tA)), close = -(ox * vs + oy * P.vel[1]) / d;
        if (close > 0) reach = M.clamp(dr.nearRadius + close * dr.leadTime, dr.nearRadius, Math.max(dr.nearRadius, dr.maxReach || dr.nearRadius));
      }
      if (!dr.near) dr.reach = reach; else if (reach > dr.reach) dr.reach = reach;
      const lim = dr.near ? dr.reach + (dr.leadTime > 0 ? 2 : 0) : reach;
      const isNear = inZone && d < lim && blocksAtHeight(DOOR_BOX, dr.zone, rho);
      if (isNear !== dr.near) {
        dr.near = isNear;
        H.events.emit(isNear ? 'door-near' : 'door-far', { id: dr.id, dist: d, quiet: dr.quiet });
      }
    }
  }

  function applyWalls() {
    for (let i = 0; i < walls.length; i++) {
      let r;
      try { r = walls[i].fn(P.pos, P.radius, P); } catch (e) { H.error('wall ' + walls[i].id, e); continue; }
      if (!r) continue;
      const l = Math.hypot(r[0], r[1], r[2]);
      if (!(l > 0)) continue;
      P.pos[0] += r[0]; P.pos[1] += r[1]; P.pos[2] += r[2];
      const nx = r[0] / l, ny = r[1] / l, nz = r[2] / l;
      const into = P.relVel[0] * nx + P.relVel[1] * ny + P.relVel[2] * nz;
      if (into < 0) { P.relVel[0] -= into * nx; P.relVel[1] -= into * ny; P.relVel[2] -= into * nz; }
      const intoD = P.drift[0] * nx + P.drift[1] * ny + P.drift[2] * nz;
      if (intoD < 0) { P.drift[0] -= intoD * nx; P.drift[1] -= intoD * ny; P.drift[2] -= intoD * nz; }
    }
  }

  // ---------------------------------------------------------------- grounded move classification
  const OK = 0, FALL = 1, STEP = 2, STEEP = 3;
  // Note: steep-uphill test for ground result g at p against the tangential move d; writes the uphill unit into tUh.
  function steepUphill(g, p, d) {
    const up = H.geo.up(p, tE);
    const cs = v3.dot(g.normal, up);
    if (cs >= COS_MAX) return false;
    tUh[0] = -(g.normal[0] - cs * up[0]); tUh[1] = -(g.normal[1] - cs * up[1]); tUh[2] = -(g.normal[2] - cs * up[2]);
    const l = v3.len(tUh);
    if (l < 1e-6) return false;
    v3.scale(tUh, tUh, 1 / l);
    return v3.dot(d, tUh) > 1e-5;
  }
  // Note: classifies the grounded feet position p reached by tangential move d; G holds the centre ground afterwards.
  function classify(p, d) {
    const fr = Math.hypot(p[0], p[2]);
    queryGround(p, fr, G);
    if (!G.found) return G.anyHigher ? STEP : FALL;
    if (G.rho - fr > 0.6) return FALL;
    if (steepUphill(G, p, d)) return STEEP;
    const dl = v3.len(d);
    if (dl > 1e-6) {
      v3.addScaled(tLead, p, d, P.radius / dl);
      queryGround(tLead, fr, GL);
      if (!GL.found && GL.anyHigher) return STEP;
      if (GL.found && GL.rho - fr <= 0.6 && steepUphill(GL, tLead, d)) return STEEP;
    }
    return OK;
  }
  function tangentialMove(out, from, to) {
    const up = H.geo.up(from, tE);
    v3.sub(out, to, from);
    return v3.addScaled(out, out, up, -v3.dot(out, up));
  }
  function removeInto(v, n) {
    const k = v3.dot(v, n);
    if (k > 0) v3.addScaled(v, v, n, -k);
  }
  // Note: resolves the grounded move tOld -> P.pos: slides along steep slopes and step faces instead of stopping dead.
  function resolveGrounded() {
    tangentialMove(tD, tOld, P.pos);
    let code = classify(P.pos, tD);
    if (code === STEEP) {
      v3.copy(tB, tUh);
      removeInto(tD, tB);
      removeInto(P.relVel, tB); removeInto(P.drift, tB);
      v3.add(P.pos, tOld, tD);
      code = classify(P.pos, tD);
      if (code === STEEP) { removeInto(P.relVel, tUh); removeInto(P.drift, tUh); code = STEP; }
    }
    if (code === STEP) {
      const t = H.geo.tangent(tOld, tA);
      const dt = v3.dot(tD, t), dy = tD[1];
      const first = Math.abs(dt) >= Math.abs(dy) ? 0 : 1;
      let ok = false;
      for (let k = 0; k < 2 && !ok; k++) {
        const axis = (first + k) % 2;
        if (axis === 0) { if (Math.abs(dt) < 1e-7) continue; v3.scale(tC, t, dt); } else { if (Math.abs(dy) < 1e-7) continue; v3.set(tC, 0, dy, 0); }
        v3.add(P.pos, tOld, tC);
        const c2 = classify(P.pos, tC);
        if (c2 === OK || c2 === FALL) {
          ok = true;
          code = c2;
          if (axis === 0) { P.relVel[1] = 0; P.drift[1] = 0; } else { const vt = v3.dot(P.relVel, t), vd = v3.dot(P.drift, t); v3.addScaled(P.relVel, P.relVel, t, -vt); v3.addScaled(P.drift, P.drift, t, -vd); }
        }
      }
      if (!ok) {
        const l = v3.len(tD);
        if (l > 1e-9) { v3.scale(tC, tD, 1 / l); removeInto(P.relVel, tC); removeInto(P.drift, tC); }
        v3.copy(P.pos, tOld);
        classify(P.pos, v3.set(tC, 0, 0, 0));
        code = G.found && G.rho - Math.hypot(P.pos[0], P.pos[2]) <= 0.6 ? OK : FALL;
      }
    }
    if (code === OK) landOn(G, false);
    else {
      P.grounded = false;
      P.airTime = 0;
      if (P.platform !== null && !(G.found && G.platformId === P.platform)) leavePlatform();
    }
  }

  // ---------------------------------------------------------------- attached platforms
  function toLocal(out, f, p) {
    const dx = p[0] - f[12], dy = p[1] - f[13], dz = p[2] - f[14];
    const sx = f[0] * f[0] + f[1] * f[1] + f[2] * f[2] || 1, sy = f[4] * f[4] + f[5] * f[5] + f[6] * f[6] || 1, sz = f[8] * f[8] + f[9] * f[9] + f[10] * f[10] || 1;
    out[0] = (dx * f[0] + dy * f[1] + dz * f[2]) / sx;
    out[1] = (dx * f[4] + dy * f[5] + dz * f[6]) / sy;
    out[2] = (dx * f[8] + dy * f[9] + dz * f[10]) / sz;
    return out;
  }
  function frameUp(g, out) {
    if (g.hasUp) return v3.copy(out, g.up);
    return v3.normalize(out, v3.set(out, g.frame[4], g.frame[5], g.frame[6]));
  }
  function attach(g) {
    ATT.id = g.platformId;
    ATT.frame.set(g.frame);
    frameUp(g, ATT.up);
    toLocal(ATT.local, ATT.frame, P.pos);
    ATT.local[1] = 0;
    P.attached = g.platformId;
    P.platform = g.platformId;
    P.grounded = true;
    v3.set(P.relVel, 0, 0, 0); v3.set(P.drift, 0, 0, 0);
    if (g.hasVelocity) v3.copy(P.platVel, g.velocity); else v3.set(P.platVel, 0, 0, 0);
    H.m4.transformPoint(P.pos, ATT.frame, ATT.local);
    reorthoHeading();
    H.events.emit('attach', { id: g.platformId });
  }
  function detach() {
    const id = ATT.id;
    P.attached = null;
    ATT.id = null;
    P.platform = null;
    v3.set(P.platVel, 0, 0, 0);
    v3.set(P.lastPlatVel, 0, 0, 0);
    P.grounded = false;
    P.airTime = 0;
    reorthoHeading();
    const d = v3.dot(P.relVel, P.up);
    v3.addScaled(P.relVel, P.relVel, P.up, -d);
    H.events.emit('detach', { id });
  }
  // Note: one substep carried by an attached platform: walk in the platform floor plane, no gravity, no jumps; false = detached.
  function attachedStep(inp, speed, hasInput) {
    H.m4.transformPoint(P.pos, ATT.frame, ATT.local);
    const g = queryGround(P.pos, Math.hypot(P.pos[0], P.pos[2]), G, ATT.id);
    if (!g.found || g.platformId !== ATT.id || !g.attach) { detach(); return false; }
    ATT.frame.set(g.frame);
    frameUp(g, ATT.up);
    reorthoHeading();
    inp.jumpQueued = false;
    const up = ATT.up;
    v3.scale(tA, P.forward, inp.move[1]);
    v3.addScaled(tA, tA, P.right, inp.move[0]);
    const d0 = v3.dot(P.relVel, up);
    v3.addScaled(P.relVel, P.relVel, up, -d0);
    const accel = hasInput ? 16 : 18;
    const ex = tA[0] * speed - P.relVel[0], ey = tA[1] * speed - P.relVel[1], ez = tA[2] * speed - P.relVel[2];
    const el = Math.hypot(ex, ey, ez), mxv = accel * DT, k = el > mxv ? mxv / el : 1;
    P.relVel[0] += ex * k; P.relVel[1] += ey * k; P.relVel[2] += ez * k;
    v3.scale(tB, P.relVel, DT);
    const f = ATT.frame;
    const sx = Math.hypot(f[0], f[1], f[2]) || 1, sz = Math.hypot(f[8], f[9], f[10]) || 1;
    ATT.local[0] += (tB[0] * f[0] + tB[1] * f[1] + tB[2] * f[2]) / (sx * sx);
    ATT.local[2] += (tB[0] * f[8] + tB[1] * f[9] + tB[2] * f[10]) / (sz * sz);
    ATT.local[1] = 0;
    H.m4.transformPoint(P.pos, f, ATT.local);
    applyWalls();
    toLocal(ATT.local, f, P.pos);
    ATT.local[1] = 0;
    H.m4.transformPoint(P.pos, f, ATT.local);
    if (g.hasVelocity) v3.copy(P.platVel, g.velocity); else v3.set(P.platVel, 0, 0, 0);
    v3.copy(P.lastPlatVel, P.platVel);
    P.grounded = true;
    P.platform = ATT.id;
    P.surface = g.surface;
    P.groundId = g.id;
    P.groundRho = Math.hypot(P.pos[0], P.pos[2]);
    P.inWater = false;
    P.waterDepth = 0;
    P.airTime = 0;
    return true;
  }

  // ---------------------------------------------------------------- zero-g float mode (X36)
  // Note: float volumes are closed rooms (node, cupola, pods); inside one an unattached player floats: grab rails, push off, drift, gentle auto-orient.
  const vols = [];
  const FL = {
    vol: null, frame: new Float32Array(16), hasFrame: false, c: [0, 0, 0], v: [0, 0, 0], fwd: [0, 0, 1], up: [0, 1, 0], upW: [0, 1, 0],
    grip: false, pushT: 0, rail: [0, 0, 0], railD: Infinity, easeT: 0, lastW: [0, 0, 0], snap: false,
  };
  const FLOAT = { REACH: 1.2, HAND: 0.35, CLIMB: 1.6, CLIMB_RUN: 2.4, GRIP_ACC: 4.5, BRAKE: 5.5, SWIM: 0.2, DRAG: 0.03, PUSH: 2.0, ORIENT: 0.5, CEN: 0.875 };
  const BODY = [[-0.625, 0.25], [0, 0.35], [0.6, 0.3]];
  const fA = [0, 0, 0], fB = [0, 0, 0], fC = [0, 0, 0], fPush = [0, 0, 0], fM = [0, 0, 0], fT = new Float32Array(16);
  const IDM = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Note: rigid frame helpers (frame = local -> world rotation + translation).
  function ptToLocal(f, p, o) { const x = p[0] - f[12], y = p[1] - f[13], z = p[2] - f[14]; o[0] = x * f[0] + y * f[1] + z * f[2]; o[1] = x * f[4] + y * f[5] + z * f[6]; o[2] = x * f[8] + y * f[9] + z * f[10]; return o; }
  function dirToLocal(f, d, o) { const x = d[0], y = d[1], z = d[2]; o[0] = x * f[0] + y * f[1] + z * f[2]; o[1] = x * f[4] + y * f[5] + z * f[6]; o[2] = x * f[8] + y * f[9] + z * f[10]; return o; }
  function dirToWorld(f, d, o) { const x = d[0], y = d[1], z = d[2]; o[0] = x * f[0] + y * f[4] + z * f[8]; o[1] = x * f[1] + y * f[5] + z * f[9]; o[2] = x * f[2] + y * f[6] + z * f[10]; return o; }
  function ptToWorld(f, p, o) { dirToWorld(f, p, o); o[0] += f[12]; o[1] += f[13]; o[2] += f[14]; return o; }
  function volFrame(vol, out) { if (vol.frame && vol.frame(out)) return true; out.set(IDM); return false; }
  // Note: the volume containing world point p (coarse `near` first, then the local `test`), or null.
  function findVol(p, skip) {
    for (let i = 0; i < vols.length; i++) {
      const vol = vols[i];
      if (vol === skip || (vol.near && !vol.near(p))) continue;
      volFrame(vol, fT);
      if (vol.test(ptToLocal(fT, p, fA))) return vol;
    }
    return null;
  }
  // Note: switches the float state to vol, keeping the world pose (frames of adjacent volumes are rigid and share their motion).
  function useVol(vol, cW, vW) {
    FL.vol = vol;
    FL.hasFrame = volFrame(vol, FL.frame);
    ptToLocal(FL.frame, cW, FL.c);
    dirToLocal(FL.frame, vW, FL.v);
    dirToLocal(FL.frame, P.forward, FL.fwd);
    dirToLocal(FL.frame, P.up, FL.up);
    v3.copy(FL.upW, P.up);
    P.floating = vol.id;
  }
  function beginFloat(vol) {
    v3.addScaled(fB, P.pos, P.up, FLOAT.CEN);
    v3.add(fC, P.relVel, P.platVel); v3.add(fC, fC, P.drift);
    P.platform = null; v3.set(P.platVel, 0, 0, 0); v3.set(P.lastPlatVel, 0, 0, 0); v3.set(P.drift, 0, 0, 0);
    useVol(vol, fB, fC);
    // Note: teleported straight into a room: take its preferred up at once instead of slowly rolling over.
    if (FL.snap && vol.up) {
      vol.up(FL.c, fA);
      const d = M.clamp(v3.dot(FL.up, fA), -1, 1);
      if (d < 0.99999) {
        v3.cross(fM, FL.up, fA);
        if (v3.len(fM) < 1e-6) v3.cross(fM, FL.up, FL.fwd);
        v3.normalize(fM, fM);
        const ang = Math.acos(d);
        v3.rotateAxis(FL.up, FL.up, fM, ang); v3.rotateAxis(FL.fwd, FL.fwd, fM, ang);
      }
      floatPose();
      v3.copy(P.prevUp, P.up); v3.copy(P.viewUp, P.up); v3.copy(P.prevPos, P.pos);
    }
    FL.snap = false;
    FL.grip = false; FL.pushT = 0; FL.railD = Infinity;
    P.grounded = false;
    H.events.emit('float', { id: vol.id, on: true });
  }
  function endFloat(emit) {
    const id = FL.vol ? FL.vol.id : null;
    FL.vol = null; FL.grip = false; P.floating = null;
    if (emit && id) H.events.emit('float', { id, on: false });
  }
  // Note: world pose from the float state (feet = centre - up * CEN); also used while frozen, so a moving room keeps carrying the view.
  function floatPose() {
    FL.hasFrame = volFrame(FL.vol, FL.frame);
    dirToWorld(FL.frame, FL.up, FL.upW); v3.normalize(FL.upW, FL.upW);
    dirToWorld(FL.frame, FL.fwd, P.forward);
    v3.copy(P.up, FL.upW);
    ptToWorld(FL.frame, FL.c, fB);
    v3.addScaled(P.pos, fB, FL.upW, -FLOAT.CEN);
  }
  function floatStep(inp) {
    const vol = FL.vol, f = FL.frame;
    // Note: carry the (mouse-turned) world heading into the old frame, then re-read the room frame.
    dirToLocal(f, P.forward, FL.fwd); dirToLocal(f, P.up, FL.up);
    ptToWorld(f, FL.c, FL.lastW);
    FL.hasFrame = volFrame(vol, f);
    const c = FL.c, v = FL.v, up = FL.up;
    v3.normalize(up, up);
    // Note: look direction and strafe axis in room coordinates.
    const cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
    v3.addScaled(fC, FL.fwd, up, -v3.dot(FL.fwd, up)); v3.normalize(fC, fC);
    const look = fA; look[0] = fC[0] * cp + up[0] * sp; look[1] = fC[1] * cp + up[1] * sp; look[2] = fC[2] * cp + up[2] * sp;
    v3.cross(fB, fC, up);
    const mx = inp.move[0], my = inp.move[1], hasIn = Math.abs(mx) + Math.abs(my) > 0.01;
    fM[0] = look[0] * my + fB[0] * mx; fM[1] = look[1] * my + fB[1] * mx; fM[2] = look[2] * my + fB[2] * mx;
    const ml = v3.len(fM); if (ml > 1) v3.scale(fM, fM, 1 / ml);
    FL.pushT -= DT;
    v3.addScaled(fPush, c, up, FLOAT.HAND);
    FL.railD = vol.rail ? vol.rail(fPush, FL.rail) : Infinity;
    FL.grip = FL.pushT <= 0 && FL.railD < FLOAT.REACH;
    if (FL.grip) {
      // Note: hand over hand: steer toward the input velocity, held within arm's reach of the rail; the grip cancels the weak spin gravity.
      const vmax = inp.run || inp.sprint ? FLOAT.CLIMB_RUN : FLOAT.CLIMB;
      let tx = fM[0] * vmax, ty = fM[1] * vmax, tz = fM[2] * vmax;
      const dx = FL.rail[0] - fPush[0], dy = FL.rail[1] - fPush[1], dz = FL.rail[2] - fPush[2], dl = Math.hypot(dx, dy, dz) || 1;
      const away = -(tx * dx + ty * dy + tz * dz) / dl;
      if (FL.railD > 0.7 && away > 0) { tx += (dx / dl) * away; ty += (dy / dl) * away; tz += (dz / dl) * away; }
      if (FL.railD > 0.75) { const k = (FL.railD - 0.75) * 3; tx += (dx / dl) * k; ty += (dy / dl) * k; tz += (dz / dl) * k; }
      const ex = tx - v[0], ey = ty - v[1], ez = tz - v[2], el = Math.hypot(ex, ey, ez), mxv = (hasIn ? FLOAT.GRIP_ACC : FLOAT.BRAKE) * DT, k = el > mxv ? mxv / el : 1;
      v[0] += ex * k; v[1] += ey * k; v[2] += ez * k;
    } else {
      let ax = fM[0] * FLOAT.SWIM, ay = fM[1] * FLOAT.SWIM, az = fM[2] * FLOAT.SWIM;
      if (!vol.inertial) {
        // Note: station-frame room: exact spin forces (centrifugal + Coriolis) act on the drifting body.
        ptToWorld(f, c, fB); dirToWorld(f, v, fC);
        const gx = W * W * fB[0] - 2 * W * fC[2], gz = W * W * fB[2] + 2 * W * fC[0];
        dirToLocal(f, v3.set(fB, gx, 0, gz), fB);
        ax += fB[0]; ay += fB[1]; az += fB[2];
      }
      v[0] += ax * DT; v[1] += ay * DT; v[2] += az * DT;
      v3.scale(v, v, 1 - FLOAT.DRAG * DT);
    }
    // Note: optional room guidance (e.g. a doorway funnel) adjusts the room-local velocity in place.
    if (vol.steer) vol.steer(c, v, DT, fM);
    // Note: Space does nothing while floating; push-off is a fresh W / forward press (fewer misclicks than E or Space).
    inp.jumpQueued = false;
    if (inp.pushQueued) {
      inp.pushQueued = false;
      if (FL.railD < FLOAT.REACH + 0.25) {
        // Note: push off along the view (keeps a little of the current drift).
        v3.scale(v, v, 0.25); v3.addScaled(v, v, look, FLOAT.PUSH);
        FL.pushT = 0.45; FL.grip = false;
        H.events.emit('jump', { pos: P.pos.slice(), surface: 'metal' });
      }
    }
    c[0] += v[0] * DT; c[1] += v[1] * DT; c[2] += v[2] * DT;
    // Note: body = three spheres along the up axis (feet, chest, head); walls push them out and soak up most of the impact.
    let impact = 0;
    if (vol.collide) {
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < BODY.length; i++) {
        v3.addScaled(fB, c, up, BODY[i][0]);
        if (!vol.collide(fB, BODY[i][1], fPush)) continue;
        const l = v3.len(fPush);
        if (!(l > 0)) continue;
        v3.add(c, c, fPush);
        const nx = fPush[0] / l, ny = fPush[1] / l, nz = fPush[2] / l, vn = v[0] * nx + v[1] * ny + v[2] * nz;
        if (vn < 0) {
          impact = Math.max(impact, -vn);
          v[0] -= 1.2 * vn * nx; v[1] -= 1.2 * vn * ny; v[2] -= 1.2 * vn * nz;
          v3.scale(v, v, 1 - Math.min(0.5, 3 * DT));
        }
      }
    }
    // Note: gentle auto-orient toward the room's preferred up (heading carried along).
    if (vol.up) {
      vol.up(c, fB);
      const d = M.clamp(v3.dot(up, fB), -1, 1);
      if (d < 0.99999) {
        v3.cross(fC, up, fB);
        let l = v3.len(fC);
        if (l < 1e-6) { v3.cross(fC, up, FL.fwd); l = v3.len(fC) || 1; }
        v3.scale(fC, fC, 1 / l);
        const ang = Math.min(Math.acos(d), FLOAT.ORIENT * DT * (0.3 + 0.7 * Math.min(1, Math.acos(d))));
        v3.rotateAxis(up, up, fC, ang); v3.rotateAxis(FL.fwd, FL.fwd, fC, ang);
      }
    }
    floatPose();
    // Note: world walls act on the feet in station-frame rooms unless the room collides the whole body itself (walls: false).
    if (!FL.hasFrame && vol.walls !== false) {
      dirToWorld(f, v, P.relVel);
      applyWalls();
      v3.addScaled(fB, P.pos, FL.upW, FLOAT.CEN);
      ptToLocal(f, fB, c); dirToLocal(f, P.relVel, v);
    }
    dirToWorld(f, v, P.relVel);
    ptToWorld(f, c, fB);
    v3.sub(P.vel, fB, FL.lastW); v3.scale(P.vel, P.vel, 1 / DT);
    v3.set(P.platVel, 0, 0, 0);
    P.grounded = false; P.airTime = 0; P.platform = null; P.surface = 'metal'; P.inWater = false; P.waterDepth = 0;
    if (impact > 0.6) H.events.emit('land', { impact, surface: 'metal' });
    // Note: feet close to an attach platform's floor (the lift cab) and roughly upright: stand on it again.
    const fr = Math.hypot(P.pos[0], P.pos[2]);
    queryGround(P.pos, fr, G);
    if (G.found && G.attach) {
      toLocal(fC, G.frame, P.pos);
      frameUp(G, fB);
      if (Math.abs(fC[1]) < 0.35 && v3.dot(FL.upW, fB) > 0.6) {
        endFloat(true);
        FL.easeT = 0.6;
        attach(G);
        P.surface = G.surface; P.groundId = G.id;
        return;
      }
    }
    // Note: left the room: another volume takes over, else normal (airborne) physics resumes.
    if (!vol.test(c)) {
      const nv = findVol(fB, vol);
      if (nv) useVol(nv, fB, P.vel);
      else { endFloat(true); v3.copy(P.relVel, P.vel); reorthoHeading(); }
    }
  }
  // Note: public float API (see API.md 13).
  api.addFloatVolume = (id, vol) => { api.removeFloatVolume(id); vols.push(Object.assign({}, vol, { id })); };
  api.removeFloatVolume = (id) => { const i = vols.findIndex((v) => v.id === id); if (i >= 0) { if (FL.vol === vols[i]) endFloat(true); vols.splice(i, 1); } };
  api.floatVolumeIds = () => vols.map((v) => v.id);
  api.float = FL;
  api.FLOAT = FLOAT;
  // Note: true while floating with a rail within push-off reach (the interaction prompt uses it).
  api.canPushOff = () => !!FL.vol && FL.railD < FLOAT.REACH + 0.25;
  // Note: moves a floating player into another volume with the same local pose (identical rooms at both ends of a transfer).
  api.floatTransfer = (toId) => {
    const vol = vols.find((v) => v.id === toId);
    if (!FL.vol || !vol) return false;
    const from = FL.vol.id;
    FL.vol = vol;
    floatPose();
    v3.copy(P.prevPos, P.pos); v3.copy(P.prevUp, P.up); v3.copy(P.viewUp, P.up);
    P.floating = vol.id;
    H.events.emit('float', { id: vol.id, on: true, from });
    return true;
  };

  // Note: FIX-F6: gameplay pose for the current-run save: world pose and velocity, plus the lift attachment (platform-local feet and heading) or the float state (room-local centre, velocity, axes).
  const arr3 = (a) => [+a[0], +a[1], +a[2]];
  const fin3 = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
  api.poseState = () => {
    const s = { pos: arr3(P.pos), vel: arr3(P.vel), fwd: arr3(P.forward), pitch: P.pitch, grounded: !!P.grounded, airTime: P.airTime, inWater: !!P.inWater, platform: null, float: null };
    if (P.attached !== null && ATT.id !== null) s.platform = { id: ATT.id, local: arr3(ATT.local), fwd: arr3(dirToLocal(ATT.frame, P.forward, [0, 0, 0])) };
    else if (FL.vol) s.float = { id: FL.vol.id, c: arr3(FL.c), v: arr3(FL.v), fwd: arr3(FL.fwd), up: arr3(FL.up) };
    return s;
  };
  // Note: FIX-F6: restores a poseState at the saved instant (platforms and rooms must already be restored); returns '' or why the pose is physically invalid.
  api.resuming = false;
  api.restorePose = (s) => {
    const was = api.resuming;
    api.resuming = true;
    try { return restorePose(s); } finally { api.resuming = was; }
  };
  function restorePose(s) {
    if (!s || !fin3(s.pos) || !fin3(s.vel)) return 'pose unreadable';
    const pitch = M.clamp(Number.isFinite(s.pitch) ? s.pitch : 0, -1.54, 1.54);
    const settle = () => {
      if (fin3(s.fwd) && v3.len(s.fwd) > 1e-6) v3.normalize(P.forward, s.fwd);
      reorthoHeading();
      P.pitch = pitch;
      v3.copy(P.prevPos, P.pos); v3.copy(P.prevUp, P.up); v3.copy(P.viewUp, P.up);
      updateZone(true);
      return '';
    };
    if (s.float) {
      const q = s.float, vol = vols.find((v) => v.id === q.id);
      if (!vol) return 'float room ' + q.id + ' missing';
      if (![q.c, q.v, q.fwd, q.up].every(fin3)) return 'float pose unreadable';
      if (!vol.test(q.c)) return 'saved float pose is outside ' + q.id;
      P.teleport(s.pos, null);
      P.attached = null; ATT.id = null; P.platform = null; P.grounded = false; P.airTime = 0;
      FL.vol = vol; FL.hasFrame = volFrame(vol, FL.frame);
      v3.copy(FL.c, q.c); v3.copy(FL.v, q.v); v3.normalize(FL.fwd, q.fwd); v3.normalize(FL.up, q.up);
      FL.grip = false; FL.pushT = 0; FL.railD = Infinity; FL.snap = false; FL.easeT = 0;
      P.floating = vol.id;
      floatPose();
      ptToWorld(FL.frame, FL.c, FL.lastW);
      dirToWorld(FL.frame, FL.v, P.relVel); v3.copy(P.vel, P.relVel);
      P.surface = 'metal'; P.inWater = false; P.waterDepth = 0;
      reorthoHeading();
      P.pitch = pitch;
      v3.copy(P.prevPos, P.pos); v3.copy(P.prevUp, P.up); v3.copy(P.viewUp, P.up);
      updateZone(true);
      H.events.emit('float', { id: vol.id, on: true });
      return '';
    }
    if (s.platform) {
      const q = s.platform;
      if (!fin3(q.local)) return 'platform pose unreadable';
      P.teleport(s.pos, null, q.id);
      if (P.attached !== q.id) return 'platform ' + q.id + ' does not carry the saved pose';
      ATT.local[0] = q.local[0]; ATT.local[1] = 0; ATT.local[2] = q.local[2];
      H.m4.transformPoint(P.pos, ATT.frame, ATT.local);
      const g = queryGround(P.pos, Math.hypot(P.pos[0], P.pos[2]), G, ATT.id);
      if (!g.found || g.platformId !== ATT.id || !g.attach) return 'saved spot is off the floor of ' + q.id;
      if (fin3(q.fwd) && v3.len(q.fwd) > 1e-6) { dirToWorld(ATT.frame, q.fwd, tA); v3.normalize(P.forward, tA); }
      reorthoHeading();
      P.pitch = pitch;
      v3.copy(P.prevPos, P.pos); v3.copy(P.prevUp, P.up); v3.copy(P.viewUp, P.up);
      updateZone(true);
      return '';
    }
    const feetRho = Math.hypot(s.pos[0], s.pos[2]);
    if (!(feetRho > 1 && feetRho < C.R_OUTER + 20) || Math.abs(s.pos[1]) > 1200) return 'saved spot is outside the station';
    if (s.grounded) {
      P.teleport(s.pos, null);
      if (!P.grounded || v3.dist(P.pos, s.pos) > 0.6) return 'no ground under the saved spot';
      v3.sub(P.relVel, s.vel, P.platVel);
      const d = v3.dot(P.relVel, P.up);
      v3.addScaled(P.relVel, P.relVel, P.up, -d);
      v3.add(P.vel, P.relVel, P.platVel);
      driveLanded = true; // Note: the saved ground-frame velocity may hold the belt part; the first step moves it into the drift.
      return settle();
    }
    // Note: airborne (jump, fall): the pose must have ground below and must not be inside a solid; velocity is kept in the station frame.
    const g = queryGround(s.pos, feetRho, G);
    if (!g.found) return g.anyHigher ? 'saved airborne spot is inside a solid' : 'no ground below the saved airborne spot';
    P.teleport(s.pos, null);
    P.attached = null; ATT.id = null; P.platform = null; P.grounded = false;
    v3.copy(P.pos, s.pos); H.geo.up(P.pos, P.up);
    v3.set(P.platVel, 0, 0, 0); v3.set(P.lastPlatVel, 0, 0, 0);
    v3.copy(P.relVel, s.vel); v3.copy(P.vel, s.vel);
    P.airTime = Number.isFinite(s.airTime) ? s.airTime : 0;
    P.inWater = false; P.waterDepth = 0;
    return settle();
  }

  function step() {
    api.simT += DT;
    const inp = H.input;
    const mx = inp.move[0], my = inp.move[1];
    const hasInput = Math.abs(mx) + Math.abs(my) > 0.01;
    const speed = inp.sprint ? 14 : inp.run ? 7 : 2.4;
    if (P.attached !== null && attachedStep(inp, Math.min(speed, 2.4), hasInput)) { inp.pushQueued = false; afterStep(); return; }
    if (P.attached === null && vols.length) {
      if (!FL.vol) { v3.addScaled(fB, P.pos, P.up, FLOAT.CEN); const vol = findVol(fB, null); if (vol) beginFloat(vol); }
      if (FL.vol) { floatStep(inp); afterStep(); return; }
    }
    inp.pushQueued = false;
    FL.snap = false;
    const up = H.geo.up(P.pos, tUp);
    const wet = P.inWater ? M.lerp(1, 0.45, M.saturate(P.waterDepth / 1.0)) : 1;

    if (P.grounded) {
      v3.scale(tA, P.forward, my);
      v3.addScaled(tA, tA, P.right, mx);
      const tx = tA[0] * speed * wet, ty = tA[1] * speed * wet, tz = tA[2] * speed * wet;
      const d = v3.dot(P.relVel, up);
      v3.addScaled(P.relVel, P.relVel, up, -d);
      const accel = hasInput ? (speed > 3 ? 11 : 16) : 18;
      const ex = tx - P.relVel[0], ey = ty - P.relVel[1], ez = tz - P.relVel[2];
      const el = Math.hypot(ex, ey, ez), mxv = accel * DT;
      const k = el > mxv ? mxv / el : 1;
      P.relVel[0] += ex * k; P.relVel[1] += ey * k; P.relVel[2] += ez * k;
      if (inp.jumpQueued) {
        inp.jumpQueued = false;
        v3.addScaled(P.relVel, P.relVel, up, 4.2 * (P.inWater ? 0.7 : 1));
        P.grounded = false;
        P.airTime = 0;
        H.events.emit('jump', { pos: P.pos.slice(), surface: P.surface });
      }
    } else {
      inp.jumpQueued = false;
      const g = api.gravityAt(P.pos, tA);
      let ax = g[0], ay = g[1], az = g[2];
      if (P.platform !== null) {
        ax -= (P.platVel[0] - P.lastPlatVel[0]) / DT;
        ay -= (P.platVel[1] - P.lastPlatVel[1]) / DT;
        az -= (P.platVel[2] - P.lastPlatVel[2]) / DT;
      }
      ax += -2 * W * P.relVel[2];
      az += 2 * W * P.relVel[0];
      if (hasInput) {
        v3.scale(tB, P.forward, my);
        v3.addScaled(tB, tB, P.right, mx);
        ax += tB[0] * 1.5; ay += tB[1] * 1.5; az += tB[2] * 1.5;
      }
      P.relVel[0] += ax * DT; P.relVel[1] += ay * DT; P.relVel[2] += az * DT;
      P.airTime += DT;
    }
    v3.copy(P.lastPlatVel, P.platVel);
    floorDriveStep();

    // Note: platform carry first; blocking below only undoes the player's own motion and the floor drift (obstacles, steps and doors treat the belt as motion, not as a platform).
    P.pos[0] += P.platVel[0] * DT; P.pos[1] += P.platVel[1] * DT; P.pos[2] += P.platVel[2] * DT;
    v3.copy(tOld, P.pos);
    P.pos[0] += (P.relVel[0] + P.drift[0]) * DT; P.pos[1] += (P.relVel[1] + P.drift[1]) * DT; P.pos[2] += (P.relVel[2] + P.drift[2]) * DT;

    applyObstacles();
    applyWalls();

    if (P.grounded) resolveGrounded();
    else airborne();

    if (P.grounded && P.attached === null) {
      H.geo.up(P.pos, tUp);
      const cosSlope = v3.dot(G.normal, tUp);
      if (G.found && cosSlope < COS_MAX) {
        v3.addScaled(tA, G.normal, tUp, -cosSlope);
        const l = v3.len(tA);
        if (l > 1e-4) v3.addScaled(P.relVel, P.relVel, tA, (W * W * Math.hypot(P.pos[0], P.pos[2]) * l * DT) / l);
      }
      const vt = Math.hypot(P.relVel[0], P.relVel[1], P.relVel[2]);
      const d = v3.dot(P.relVel, tUp);
      v3.addScaled(P.relVel, P.relVel, tUp, -d);
      const vt2 = Math.hypot(P.relVel[0], P.relVel[1], P.relVel[2]);
      if (vt2 > 1e-6) v3.scale(P.relVel, P.relVel, vt / vt2);
    }
    afterStep();
  }

  // Note: floor drive: the drift follows the active drive's floor velocity at its ease rate and decays at the ground friction elsewhere; a jump or fall folds it into the own velocity (momentum is kept), a landing on a drive moves the matching part back.
  const driveOut = { v: [0, 0, 0], ease: 0 };
  let driveLanded = false;
  function floorDriveStep() {
    const dr = P.drift;
    if (!P.grounded || P.attached !== null || P.platform !== null) {
      if (dr[0] || dr[1] || dr[2]) { v3.add(P.relVel, P.relVel, dr); v3.set(dr, 0, 0, 0); }
      if (P.attached !== null || P.platform !== null) driveLanded = false;
      return;
    }
    let on = false;
    for (let i = 0; i < floorDrives.length && !on; i++) {
      driveOut.v[0] = 0; driveOut.v[1] = 0; driveOut.v[2] = 0; driveOut.ease = 0;
      try { on = !!floorDrives[i].fn(P, P.groundId, P.groundRho, driveOut); } catch (e) { H.error('floor drive ' + floorDrives[i].id, e); on = false; }
    }
    const up = H.geo.up(P.pos, tUp), B = C.BELT || {};
    const dUp = v3.dot(dr, up);
    v3.addScaled(dr, dr, up, -dUp);
    if (driveLanded) {
      driveLanded = false;
      const dl = on ? v3.len(driveOut.v) : 0;
      if (dl > 1e-6) {
        const k = M.clamp(v3.dot(P.relVel, driveOut.v) / dl, 0, dl);
        v3.addScaled(dr, dr, driveOut.v, k / dl);
        v3.addScaled(P.relVel, P.relVel, driveOut.v, -k / dl);
      }
    }
    if (on) {
      const rate = (driveOut.ease > 0 ? driveOut.ease : B.driftEase || 6) * DT;
      const ex = driveOut.v[0] - dr[0], ey = driveOut.v[1] - dr[1], ez = driveOut.v[2] - dr[2];
      const el = Math.hypot(ex, ey, ez), k = el > rate ? rate / el : 1;
      dr[0] += ex * k; dr[1] += ey * k; dr[2] += ez * k;
    } else {
      const l = v3.len(dr), cut = (B.exitFriction || 18) * DT;
      if (l <= cut) v3.set(dr, 0, 0, 0); else v3.scale(dr, dr, (l - cut) / l);
    }
  }
  // Note: airborne landing; a raised solid entered from the side undoes the tangential part of the step; ceilings stop the head.
  function airborne() {
    let feetRho = Math.hypot(P.pos[0], P.pos[2]);
    let g = queryGround(P.pos, feetRho, G);
    if (!g.found && g.anyHigher) {
      const up = H.geo.up(tOld, tE);
      v3.sub(tD, P.pos, tOld);
      const dUp = v3.dot(tD, up);
      v3.addScaled(tD, tD, up, -dUp);
      const l = v3.len(tD);
      v3.addScaled(P.pos, tOld, up, dUp);
      if (l > 1e-9) { v3.scale(tC, tD, 1 / l); removeInto(P.relVel, tC); }
      feetRho = Math.hypot(P.pos[0], P.pos[2]);
      g = queryGround(P.pos, feetRho, G);
      if (!g.found && g.anyHigher) {
        v3.copy(P.pos, tOld);
        const vUp = v3.dot(P.relVel, up);
        if (vUp < 0) v3.addScaled(P.relVel, P.relVel, up, -vUp);
        feetRho = Math.hypot(P.pos[0], P.pos[2]);
        g = queryGround(P.pos, feetRho, G);
        if (!g.found && g.anyHigher && feetRho - g.nearestHigher < 3) {
          // Note: still inside a solid (e.g. detached below a floor): pop up onto the nearest surface above.
          setRho(P.pos, g.nearestHigher);
          feetRho = g.nearestHigher;
          g = queryGround(P.pos, feetRho, G);
        }
      }
    }
    H.geo.up(P.pos, tUp);
    if (g.found && g.hasCeiling && feetRho - P.height < g.ceilingRho) {
      setRho(P.pos, g.ceilingRho + P.height);
      feetRho = g.ceilingRho + P.height;
      const vUp = v3.dot(P.relVel, tUp);
      if (vUp > 0) v3.addScaled(P.relVel, P.relVel, tUp, -vUp);
    }
    if (g.found) {
      const vUp = v3.dot(P.relVel, tUp);
      if (feetRho >= g.rho - 0.01 && vUp <= 0.05) {
        const impact = -vUp;
        if (P.platform !== null && g.platformId !== P.platform) leavePlatform();
        landOn(g, true);
        H.events.emit('land', { impact, surface: P.surface });
      } else if (P.platform !== null && g.platformId !== P.platform) leavePlatform();
    } else if (P.platform !== null) leavePlatform();
  }

  function afterStep() {
    reorthoHeading();
    v3.add(P.vel, P.relVel, P.platVel); v3.add(P.vel, P.vel, P.drift);
    const vUp2 = v3.dot(P.relVel, P.up);
    P.speed = Math.sqrt(Math.max(0, v3.lenSq(P.relVel) - vUp2 * vUp2));
    // Note: g-meter readings: spin gravity at the feet and the apparent weight (0 in free fall; floating counts as free fall).
    P.gSpin = api.apparentG(P.pos, null);
    P.gApp = P.grounded ? api.apparentG(P.pos, P.vel) : 0;
    if (P.grounded) {
      P.bobPhase += (P.speed * DT) / 0.75 * Math.PI * 0.5;
      P.stepDist += P.speed * DT;
      const stride = 0.72 + P.speed * 0.07;
      if (P.stepDist > stride) { P.stepDist = 0; H.events.emit('step', { surface: P.surface, speed: P.speed }); }
      if (P.platform === null && G.id !== '' && !P.inWater) {
        P.lastSafe = P.lastSafe || [0, 0, 0];
        v3.copy(P.lastSafe, P.pos);
      }
    }
    const rhoNow = Math.hypot(P.pos[0], P.pos[2]);
    if (!Number.isFinite(rhoNow) || rhoNow > C.R_OUTER + 80 || Math.abs(P.pos[1]) > 2000 || (P.airTime > 15 && P.zone === 'exterior') || P.airTime > 120) respawn();
  }

  function landOn(g, fromAir) {
    if (g.attach) { attach(g); P.surface = g.surface; P.groundId = g.id; return; }
    setRho(P.pos, g.rho);
    P.grounded = true;
    P.airTime = 0;
    P.surface = g.surface;
    P.groundId = g.id;
    P.groundRho = g.rho;
    P.inWater = g.hasWater && g.waterRho < g.rho - 0.05;
    P.waterDepth = P.inWater ? g.rho - g.waterRho : 0;
    if (P.inWater && P.waterDepth > 0.08) P.surface = 'water';
    if (g.platformId !== null) {
      if (P.platform !== g.platformId && fromAir) {
        v3.add(P.relVel, P.relVel, P.platVel);
        v3.sub(P.relVel, P.relVel, g.velocity);
      }
      P.platform = g.platformId;
      v3.copy(P.platVel, g.velocity);
    } else if (P.platform !== null) {
      leavePlatform();
    }
    if (fromAir) {
      const up = H.geo.up(P.pos, tC);
      const d = v3.dot(P.relVel, up);
      v3.addScaled(P.relVel, P.relVel, up, -d);
      driveLanded = true;
    }
  }
  function leavePlatform() {
    v3.add(P.relVel, P.relVel, P.platVel);
    v3.set(P.platVel, 0, 0, 0);
    v3.set(P.lastPlatVel, 0, 0, 0);
    P.platform = null;
  }
  function respawn() {
    const p = P.lastSafe || (H.places.get('plaza-A') || {}).pos;
    if (p) {
      H.warn('player respawned (fell or airborne too long)');
      P.teleport(p.slice ? p.slice() : p, null);
    }
  }

  let acc2 = 0;
  const look = [0, 0];
  api.alpha = 1;
  api.update = (dt) => {
    const inp = H.input;
    inp.poll();
    inp.consumeLook(look);
    const frozen = P.frozen || H.camera.mode !== 'walk' || H.app.paused || !H.app.started;
    if (!frozen && (look[0] || look[1])) {
      const s = inp.sensitivity;
      v3.rotateAxis(P.forward, P.forward, P.up, -look[0] * s);
      P.pitch = M.clamp(P.pitch - look[1] * s * (inp.invertY ? -1 : 1), -1.54, 1.54);
      reorthoHeading();
    }
    if (frozen) {
      acc2 = 0;
      api.alpha = 1;
      if (FL.vol && FL.vol.frame) { floatPose(); v3.copy(P.viewUp, P.up); }
      v3.copy(P.prevPos, P.pos);
      inp.jumpQueued = false;
      updateInteraction();
      return;
    }
    acc2 += dt;
    let n = 0;
    while (acc2 >= DT && n < 12) {
      for (let i = 0; i < stepHooks.length; i++) { try { stepHooks[i].fn(DT); } catch (e) { H.error('step hook ' + stepHooks[i].id, e); } }
      v3.copy(P.prevPos, P.pos);
      v3.copy(P.prevUp, P.up);
      if (P.platform !== null && P.attached === null) {
        const g = queryGround(P.pos, Math.hypot(P.pos[0], P.pos[2]), G);
        if (g.found && g.platformId === P.platform && g.hasVelocity) v3.copy(P.platVel, g.velocity);
      }
      step();
      acc2 -= DT;
      n++;
    }
    if (n === 12) acc2 = 0;
    api.alpha = M.clamp(acc2 / DT, 0, 1);
    // Note: the view up follows an attached platform (blended between the last two substeps with alpha, like the eye) and eases back to up(p) after detaching.
    if (FL.easeT > 0 && P.attached !== null) {
      // Note: just grabbed the cab floor from a float: ease the view up instead of snapping.
      FL.easeT -= dt;
      v3.lerp(P.viewUp, P.viewUp, P.up, 1 - Math.exp(-dt / 0.2));
      v3.normalize(P.viewUp, P.viewUp);
    } else if (P.attached !== null || FL.vol) { v3.lerp(P.viewUp, P.prevUp, P.up, api.alpha); v3.normalize(P.viewUp, P.viewUp); }
    else {
      const c = v3.dot(P.viewUp, P.up);
      if (c > 0.99999) v3.copy(P.viewUp, P.up);
      else {
        const k = 1 - Math.exp(-dt / 0.3);
        v3.lerp(P.viewUp, P.viewUp, P.up, c < -0.5 ? 1 : k);
        v3.normalize(P.viewUp, P.viewUp);
      }
    }
    updateZone(false);
    updateDoors();
    updateInteraction();
  };

  // ---------------------------------------------------------------- interaction
  let lastPrompt = null, noteText = '', noteUntil = 0;
  api.notice = (text, secs) => { noteText = String(text || ''); noteUntil = api.simT + (secs > 0 ? secs : 3); };
  const eye = [0, 0, 0];
  const cur = { id: '', prompt: '', def: null, alt: null };
  function updateInteraction() {
    const I = H.interact;
    let best = null, bestPri = -Infinity, bestDef = null;
    if (H.input.enabled && H.camera.mode === 'walk') {
      P.eye(eye);
      const f = H.camera.forward;
      for (let i = 0; i < I.list.length; i++) {
        const d = I.list[i];
        let r;
        try { r = d.test(eye, f); } catch (e) { H.error('interact.test ' + d.id, e); continue; }
        if (r && (r.priority || 0) > bestPri) { best = r; bestPri = r.priority || 0; bestDef = d; }
      }
    }
    if (best) { cur.id = bestDef.id; cur.prompt = best.prompt; cur.def = bestDef; cur.alt = best.alt && best.alt.key && best.alt.text ? best.alt : null; I.current = cur; } else I.current = null;
    // Note: zero-g push-off hint (key W, not an E interaction) shows when no E prompt is up.
    const hint = !best && H.input.enabled && H.camera.mode === 'walk' && api.canPushOff() ? 'Push off' : '';
    I.hint = hint;
    // Note: a notice (api.notice) shows in the prompt line without a key while no E prompt is up, for its seconds of physics time.
    const note = !best && noteText && noteUntil > api.simT ? noteText : '';
    const text = best ? best.prompt : note || hint;
    const key = best ? 'E' : note ? '' : 'W';
    // Note: G19.5: an offer may carry a generic second key chip (alt = {key, text}) in the same style, after the E text.
    const alt = best && cur.alt ? cur.alt : null;
    const sig = text + (alt ? '\u0000' + alt.key + alt.text : '');
    if (sig !== lastPrompt) {
      lastPrompt = sig;
      const el = document.getElementById('hud-prompt');
      if (el && !I.customPrompt) el.innerHTML = text ? (key ? '<span class="key">' + key + '</span>' : '') + escapeHtml(text) + (alt ? ' <span class="key">' + escapeHtml(alt.key) + '</span>' + escapeHtml(alt.text) : '') : '';
      H.events.emit('prompt', { text, key: text ? key : '', alt: alt ? { key: alt.key, text: alt.text } : null });
    }
    if (H.input.interactQueued) {
      H.input.interactQueued = false;
      if (bestDef) {
        try { bestDef.activate(); } catch (e) { H.error('interact.activate ' + bestDef.id, e); }
        H.events.emit('interact', { id: bestDef.id });
      }
    }
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }


  api.player = P;
  api.attachment = ATT;
  api.queryGroundRaw = queryGround;
  return api;
})();
H.player = H.phys.player;
} catch (e) { __halcyonFileError("08-physics.js", e); } }
