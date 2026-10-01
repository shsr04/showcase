'use strict';
// Note: F4 audit (service-group placement) without a browser: boots the real placement code headless (lib/ship-headless.cjs) and measures geometry.
// Note: evidence class: Source/geometry (2-D (s,y) ray and grid checks on the real H.phys obstacles); not a walkthrough, not a fresh-player result.
// Usage: node scripts/guided-service-groups-check.cjs [--json]   (exit 1 on any FAIL, about 25 s)
const { loadShip } = require('./lib/ship-headless.cjs');

const JSON_OUT = process.argv.includes('--json');
const EYE = 1.6, FOV_HALF = 45, PLAYER_R = 0.36, LANE_CLEAR = 0.4, CELL = 0.1, STEP_UP = 0.45, SIGHT_H = 1.0, NEAR_MAX = 3.0;
const GROUPS = [
  { name: 'Ops', wing: 'ops', room: 'OPERATIONS', term: 'term.ops.main', docs: [], panels: [], stations: ['station.ops'], otherDocs: ['doc.ops'] },
  { name: 'COMMS', wing: 'ops', room: 'COMMS', term: 'term.comms.prog', docs: [], panels: [], stations: ['station.comms'] },
  { name: 'CONTROL ROOM 1', wing: 'mh1', room: 'CONTROL ROOM 1', term: 'term.thermal.prog', docs: ['doc.thermal'], panels: [], stations: ['station.thermal'] },
  { name: 'SWITCHGEAR', wing: 'switch', room: 'SWITCHGEAR', term: 'term.power.prog', docs: [], panels: ['panel.power.cb.s4.hull'], stations: ['station.board.s4'], otherDocs: ['doc.power'] },
  { name: 'POWER CONTROL', wing: 'pwr', room: 'POWER CONTROL', term: 'doc.power', docs: [], panels: [], stations: [] },
  { name: 'FABRICATION HALL', wing: 'fab', room: 'FABRICATION HALL', term: 'term.robotics.prog', docs: ['doc.robotics'], panels: [], stations: ['station.receiver_service', 'station.fab'], repair: ['comms.receiver_b.repair_button', 'comms.receiver_b.repair_backup_button'] },
  { name: 'RECEIVING · RFID', wing: 'spares', room: 'RECEIVING · RFID', term: 'term.stores.vault', docs: [], panels: [], stations: [] },
];

const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');
const pad = (s, n) => String(s).padEnd(n);

async function main() {
  const t0 = Date.now();
  const { H } = await loadShip({ log: (m) => { if (!JSON_OUT) console.error('[headless] ' + m); } });
  const OPS = H.ops, R = H.C.R_FLOOR, L = 2 * Math.PI * R;
  const wrapD = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
  const items = H.phys.hashes.ring.items;
  const stations = OPS.panelControls.stations();
  const controlsAll = OPS.panelControls.list();
  const out = { rooms: [], fails: [] };

  function checkRoom(G) {
    const w = H.ring.wings[G.wing];
    const r = w && w.rooms.find((q) => q.label === G.room);
    const rep = { name: G.name, room: G.room, fails: [], warns: [] };
    const fail = (c, msg) => { rep.fails.push(c + ' ' + msg); out.fails.push(G.name + ': ' + c + ' ' + msg); };
    const warn = (c, msg) => rep.warns.push(c + ' ' + msg);
    if (!r) { fail('F0', 'room not found'); return rep; }
    const T = OPS.term.get(G.term);
    if (!T || !T.pos) { fail('F0', G.term + ' not placed'); return rep; }
    const base = T.base, inw = r.inw, yH = r.y1 - 1.5 * inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), yF = yH + inw * depth;
    const doorS = r.door === null || r.door === undefined ? r.sc : r.door, sc = r.sc;
    const X = (s) => wrapD(s - sc);
    const yLo = Math.min(yH, yF), yHi = Math.max(yH, yF), xLo = X(r.s0), xHi = xLo + (r.s1 - r.s0);
    rep.rect = { x: [xLo, xHi].map(f1), y: [yLo, yHi].map(f1), door: f1(X(doorS)), inw };
    // Note: obstacles of this level near the room, in room-local x.
    const obs = [];
    for (const o of items) {
      const ob = o.rho0 === undefined ? R : o.rho0;
      if (Math.abs(ob - base) > 1.2) continue;
      const x = wrapD(o.s - sc);
      if (x < xLo - 5 || x > xHi + 5 || o.y < yLo - 5 || o.y > yHi + 5) continue;
      obs.push({ o, x, y: o.y, hMax: o.hMax, type: o.type, hw: o.hw, hd: o.hd, r: o.r, ca: o.ca, sa: o.sa, tag: o.tag });
    }
    const distTo = (q, px, py) => {
      const ax = px - q.x, ay = py - q.y;
      if (q.type === 'circle') return Math.hypot(ax, ay) - q.r;
      const lx = ax * q.ca + ay * q.sa, ly = -ax * q.sa + ay * q.ca;
      return Math.hypot(lx - Math.max(-q.hw, Math.min(q.hw, lx)), ly - Math.max(-q.hd, Math.min(q.hd, ly)));
    };
    const clearAt = (px, py, ex) => { let d = 9; for (const q of obs) if (q.hMax >= STEP_UP && q !== ex) d = Math.min(d, distTo(q, px, py)); return d; };
    const ownOf = (tag, x, y) => obs.find((q) => q.tag === tag && Math.hypot(q.x - x, q.y - y) < 0.08) || null;
    const world2 = (p) => ({ x: wrapD(H.geo.theta(p) * R - sc), y: p[1] });
    const facing = (pos, normal) => { const tg = H.geo.tangent(pos), nT = H.v3.dot(normal, tg), nY = normal[1], l = Math.hypot(nT, nY) || 1; return [nT / l, nY / l]; };
    const inRoom = (x, y, m = 0.1) => x > xLo + m && x < xHi - m && y > yLo + m && y < yHi - m;
    // Note: 2-D sight line: false when a box or circle of the given minimum height crosses the segment (excluded colliders are the target's own).
    const segBlock = (ax, ay, bx, by, excl, hMin) => {
      for (const q of obs) {
        if (q.hMax <= hMin || excl.includes(q)) continue;
        if (q.type === 'circle') {
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((q.x - ax) * dx + (q.y - ay) * dy) / l2));
          if (Math.hypot(ax + dx * t - q.x, ay + dy * t - q.y) < q.r) return q;
          continue;
        }
        const pax = ax - q.x, pay = ay - q.y, pbx = bx - q.x, pby = by - q.y;
        const lax = pax * q.ca + pay * q.sa, lay = -pax * q.sa + pay * q.ca, lbx = pbx * q.ca + pby * q.sa, lby = -pbx * q.sa + pby * q.ca;
        let t0 = 0, t1 = 1;
        const dx = lbx - lax, dy = lby - lay;
        let hit = true;
        for (const [p, d, hh] of [[lax, dx, q.hw], [lay, dy, q.hd]]) {
          if (Math.abs(d) < 1e-9) { if (Math.abs(p) > hh) hit = false; continue; }
          let ta = (-hh - p) / d, tb = (hh - p) / d;
          if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
          if (t0 > t1) hit = false;
        }
        if (hit) return q;
      }
      return null;
    };
    // Note: walkable grid over the room plus 1.6 m of hall; value = clearance to the nearest solid collider (-1 = no floor).
    const gx0 = xLo - 0.5, gy0 = yLo - 1.7, GW = Math.ceil((xHi - xLo + 1) / CELL) + 1, GH = Math.ceil((yHi - yLo + 3.4) / CELL) + 1;
    const clr = new Float32Array(GW * GH).fill(9);
    for (const q of obs) {
      if (q.hMax < STEP_UP) continue;
      const ext = (q.type === 'circle' ? q.r : Math.hypot(q.hw, q.hd)) + 0.8;
      const i0 = Math.max(0, Math.floor((q.x - ext - gx0) / CELL)), i1 = Math.min(GW - 1, Math.ceil((q.x + ext - gx0) / CELL));
      const j0 = Math.max(0, Math.floor((q.y - ext - gy0) / CELL)), j1 = Math.min(GH - 1, Math.ceil((q.y + ext - gy0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = distTo(q, gx0 + i * CELL, gy0 + j * CELL); if (d < clr[j * GW + i]) clr[j * GW + i] = d; }
    }
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const g = H.phys.groundBelow(H.geo.cyl((sc + gx0 + i * CELL) / R, gy0 + j * CELL, base - 1.0));
      if (!g || Math.abs(g.rho - base) >= 0.6) clr[j * GW + i] = -1;
    }
    const lane = (a, b, clearance) => {
      const ci = (p) => [Math.round((p.x - gx0) / CELL), Math.round((p.y - gy0) / CELL)];
      const [ai, aj] = ci(a), [bi, bj] = ci(b);
      if (ai < 0 || aj < 0 || ai >= GW || aj >= GH) return { ok: false, why: 'start outside grid' };
      const dist = new Float64Array(GW * GH).fill(1e9), heap = [[0, ai + aj * GW]];
      dist[ai + aj * GW] = 0;
      const push = (e) => { heap.push(e); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let m = k; const l = 2 * k + 1, rr = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (rr < heap.length && heap[rr][0] < heap[m][0]) m = rr; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
      const fr = (i, j) => i >= 0 && j >= 0 && i < GW && j < GH && clr[j * GW + i] >= clearance;
      const tol = 2;
      while (heap.length) {
        const [d, k] = pop();
        if (d > dist[k]) continue;
        const i = k % GW, j = (k - i) / GW;
        if (Math.abs(i - bi) <= tol && Math.abs(j - bj) <= tol) return { ok: true, len: d };
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue;
          const i2 = i + di, j2 = j + dj;
          if (!fr(i2, j2)) continue;
          if (di && dj && (!fr(i + di, j) || !fr(i, j + dj))) continue;
          const nd = d + (di && dj ? 1.414 : 1) * CELL, k2 = i2 + j2 * GW;
          if (nd < dist[k2]) { dist[k2] = nd; push([nd, k2]); }
        }
      }
      return { ok: false, why: 'no path at clearance ' + clearance };
    };

    // ---- door and terminal
    const door = { x: X(doorS), y: yH }, thr = { x: door.x, y: yH + inw * 1.2 }, hall = { x: door.x, y: yH - inw * 1.2 };
    rep.door = { thr: [f1(thr.x), f1(thr.y)], clrThr: f2(clearAt(thr.x, thr.y)) };
    const tn = facing(T.pos, T.normal), ts = world2(T.screen), tst = world2(T.stand), up = H.geo.up(T.pos);
    const screenH = H.v3.dot(H.v3.sub([0, 0, 0], T.screen, T.pos), up);
    const tOwn = ownOf('ops-ui', wrapD(T.s - sc), T.y);
    const tInfo = { id: T.id, role: T.role, s: T.s, y: T.y, n: tn.map(f2), screen: [f1(ts.x), f1(ts.y)], screenH: f2(screenH), stand: [f1(tst.x), f1(tst.y)], standClr: f2(clearAt(tst.x, tst.y)) };
    // Note: doorway visibility = 90 degree frustum from the threshold looking inward, screen front toward the viewer, 2-D sight line free of colliders > 1 m.
    const sight = (T0, label) => {
      const tt = OPS.term.get(T0);
      if (!tt || !tt.pos) return { id: T0, placed: false };
      const n = facing(tt.pos, tt.normal), sp = world2(tt.screen), own = ownOf('ops-ui', wrapD(tt.s - sc), tt.y);
      const vx = sp.x - thr.x, vy = sp.y - thr.y, d = Math.hypot(vx, vy);
      const bearing = Math.acos(Math.max(-1, Math.min(1, (vy * inw) / d))) * 180 / Math.PI * (vx < 0 ? -1 : 1);
      const frontDot = (-vx * n[0] - vy * n[1]) / d;
      const blocker = segBlock(thr.x, thr.y, sp.x, sp.y, own ? [own] : [], SIGHT_H);
      const sh = H.v3.dot(H.v3.sub([0, 0, 0], tt.screen, tt.pos), H.geo.up(tt.pos));
      const elev = Math.atan2(sh - EYE, d) * 180 / Math.PI;
      const px = (480 * 0.9 * Math.abs(frontDot)) / d; // Note: f = 480 px for 90 degrees at 960 px; screen 0.9 m wide.
      return { id: T0, label, dist: d, bearing, frontDot, blocked: blocker ? (blocker.tag || blocker.type) + '@' + f1(blocker.x) + ',' + f1(blocker.y) : null, elev, screenPx: px, labelPx: (21 / 384) * px, inFov: Math.abs(bearing) <= FOV_HALF, facing: frontDot > 0.05 };
    };
    const vis = sight(G.term, 'prog');
    vis.visible = vis.inFov && vis.facing && !vis.blocked && Math.abs(vis.elev) < 29;
    rep.doorView = vis;
    if (!vis.visible) fail('V1', `${G.term} not visible from door threshold: bearing ${f1(vis.bearing)} deg (limit +-${FOV_HALF}), front-dot ${f2(vis.frontDot)}, blocked by ${vis.blocked || 'none'}, dist ${f1(vis.dist)} m`);
    if (vis.labelPx < 6) warn('V2', `role label text only ${f1(vis.labelPx)} px high at ${f1(vis.dist)} m`);
    rep.docViews = [...G.docs, ...(G.otherDocs || [])].map((id) => { const dt = OPS.term.get(id); return dt && dt.room === G.room ? Object.assign(sight(id, 'doc'), {}) : { id, room: dt && dt.room }; });

    // ---- footprints
    const items2 = [];
    const addItem = (kind, id, x, y, own, stand) => items2.push({ kind, id, x, y, own, stand });
    addItem('term', T.id, wrapD(T.s - sc), T.y, ownOf('ops-ui', wrapD(T.s - sc), T.y), tst);
    const docs = G.docs.concat(G.panels).map((id) => OPS.term.get(id)).filter(Boolean);
    for (const d of docs) addItem(d.role, d.id, wrapD(d.s - sc), d.y, ownOf('ops-ui', wrapD(d.s - sc), d.y), world2(d.stand));
    const stInfos = [];
    const myStations = stations.filter((s) => G.stations.includes(s.id));
    for (const s of myStations) {
      if (!s.placed) { fail('S0', `${s.id} not placed (dbg ${JSON.stringify(s.dbg)})`); continue; }
      const x = wrapD(s.s - sc), n = facing(s.pos, s.normal), own = ownOf('ops-controls', x, s.y), stand = world2(s.stand);
      const cells = controlsAll.filter((c) => c.station === s.id && Array.isArray(c.pos)).map((c) => Object.assign(world2(c.pos), { id: c.id, h: H.v3.dot(H.v3.sub([0, 0, 0], c.pos, s.pos), H.geo.up(s.pos)) }));
      stInfos.push({ s, x, y: s.y, n, own, stand, cells });
      addItem('station', s.id, x, s.y, own, stand);
    }
    for (const it of items2) {
      if (!it.own) { fail('P0', `${it.id} has no collider`); continue; }
      if (!inRoom(it.x, it.y, 0.0)) fail('P1', `${it.id} centre (${f1(it.x + sc)}, ${f1(it.y)}) outside room ${G.room}`);
      const bad = new Set();
      const q = it.own;
      for (let a = -q.hw + 0.03; a <= q.hw - 0.03; a += 0.06) for (let b = -q.hd + 0.03; b <= q.hd - 0.03; b += 0.06) {
        const px = q.x + a * q.ca - b * q.sa, py = q.y + a * q.sa + b * q.ca;
        for (const o2 of obs) if (o2 !== q && o2.hMax >= STEP_UP && distTo(o2, px, py) <= 0) bad.add((o2.tag || o2.type) + '@' + f1(o2.x + sc) + ',' + f1(o2.y));
      }
      it.overlap = [...bad];
      if (bad.size) fail('P2', `${it.id} collider overlaps ${[...bad].join(' ')}`);
      it.standClr = clearAt(it.stand.x, it.stand.y);
      if (it.standClr < PLAYER_R) fail('P3', `${it.id} standing point (${f1(it.stand.x + sc)}, ${f1(it.stand.y)}) inside a collider, clearance ${f2(it.standClr)} < ${PLAYER_R}`);
    }

    // ---- door sweep (inside strip, sliding leaf zone)
    const dd = (H.ring.doors || []).find((q) => Math.abs(wrapD(q.s - doorS)) < 0.7 && Math.abs(q.y - yH) < 0.7);
    const dw = dd ? dd.w : 2.4;
    const sweepBad = new Set();
    const sweepNear = new Set();
    for (let x = door.x - dw / 2 - 0.3; x <= door.x + dw / 2 + 0.3; x += 0.05) for (let k = 0.3; k <= 1.6; k += 0.1) {
      const y = yH + inw * k, inside = Math.abs(x - door.x) <= dw / 2 + 0.05;
      for (const q of obs) if (q.hMax >= STEP_UP && distTo(q, x, y) <= 0) (inside ? sweepBad : sweepNear).add((q.tag || q.type) + '@' + f1(q.x + sc) + ',' + f1(q.y));
    }
    for (const b of sweepBad) sweepNear.delete(b);
    rep.door.w = dw; rep.door.sweepBlockers = [...sweepBad]; rep.door.sweepNear = [...sweepNear];
    // Note: the opening (leaf travel zone) must be free 1.6 m deep; furniture within 0.3 m of the opening edge is only a warning.
    if (sweepBad.size) fail('D1', `door opening zone (${f1(dw)} m wide, 1.6 m deep) hit by ${[...sweepBad].join(' ')}`);
    if (sweepNear.size) warn('D1', `furniture within 0.3 m of the door opening edge: ${[...sweepNear].join(' ')}`);
    if (clearAt(thr.x, thr.y) < PLAYER_R) fail('D2', `door threshold clearance ${f2(clearAt(thr.x, thr.y))} < ${PLAYER_R}`);

    // ---- lanes
    rep.lanes = [];
    const laneCheck = (name, a, b, clear, code) => {
      const res = lane(a, b, clear);
      const straight = Math.hypot(a.x - b.x, a.y - b.y);
      rep.lanes.push({ name, clearance: clear, ok: res.ok, len: res.len ? +res.len.toFixed(1) : null, straight: +straight.toFixed(1), why: res.why || null });
      if (!res.ok) fail(code, `lane ${name} (width ${f1(clear * 2)} m): ${res.why}`);
      return res;
    };
    laneCheck('door->' + G.term + ' stand', thr, tst, LANE_CLEAR, 'L1');
    laneCheck('' + G.term + ' stand->hall', tst, hall, LANE_CLEAR, 'L2');
    for (const si of stInfos) {
      laneCheck('door->' + si.s.id + ' stand', thr, si.stand, LANE_CLEAR, 'L3');
      const rr = laneCheck(G.term + ' stand->' + si.s.id + ' stand', tst, si.stand, PLAYER_R, 'L4');
      if (rr.ok && rr.len > 2 * Math.hypot(tst.x - si.stand.x, tst.y - si.stand.y) + 3) fail('L4', `walk ${f1(rr.len)} m from ${G.term} stand to ${si.s.id} stand is a detour (straight ${f1(Math.hypot(tst.x - si.stand.x, tst.y - si.stand.y))} m)`);
    }
    for (const d of docs) {
      const ds = world2(d.stand);
      laneCheck('door->' + d.id + ' stand', thr, ds, LANE_CLEAR, 'L5');
    }

    // ---- stations vs terminal
    rep.terminal = tInfo;
    rep.docs = docs.map((d) => { const ds = world2(d.stand); return { id: d.id, role: d.role, s: +d.s.toFixed(1), y: +d.y.toFixed(1), toTermCentre: +Math.hypot(wrapD(d.s - T.s), d.y - T.y).toFixed(1), toTermStand: +Math.hypot(ds.x - tst.x, ds.y - tst.y).toFixed(1) }; });
    for (const d of rep.docs) if (d.toTermCentre > 8) warn('G1', `${d.id} is ${d.toTermCentre} m from ${G.term}`);
    rep.stations = stInfos.map((si) => {
      const near = si.cells.map((c) => ({ c, d: Math.hypot(c.x - tst.x, c.y - tst.y) })).sort((a, b) => a.d - b.d);
      const far = near[near.length - 1];
      const own = [si.own, tOwn || ownOf('ops-ui', wrapD(T.s - sc), T.y)].filter(Boolean);
      const eye = { x: tst.x, y: tst.y };
      const seen = si.cells.map((c) => {
        const f = ((eye.x - c.x) * si.n[0] + (eye.y - c.y) * si.n[1]) / (Math.hypot(eye.x - c.x, eye.y - c.y) || 1);
        const blocker = segBlock(eye.x, eye.y, c.x, c.y, own, SIGHT_H);
        return { id: c.id, ok: f > 0.05 && !blocker, front: f, blocker: blocker ? (blocker.tag || blocker.type) + '@' + f1(blocker.x + sc) + ',' + f1(blocker.y) : null };
      });
      const nSeen = seen.filter((q) => q.ok).length;
      const lookDir = [-tn[0], -tn[1]];
      const cen = si.cells.length ? { x: near[0].c.x, y: near[0].c.y } : { x: si.x, y: si.y };
      const ang = Math.acos(Math.max(-1, Math.min(1, ((cen.x - tst.x) * lookDir[0] + (cen.y - tst.y) * lookDir[1]) / (Math.hypot(cen.x - tst.x, cen.y - tst.y) || 1)))) * 180 / Math.PI;
      const rec = { id: si.s.id, s: +si.s.s.toFixed(1), y: +si.s.y.toFixed(1), n: si.n.map(f2), cols: si.s.rows, cells: si.cells.length, standDist: +Math.hypot(si.stand.x - tst.x, si.stand.y - tst.y).toFixed(1), nearest: +near[0].d.toFixed(2), farthest: +far.d.toFixed(2), centreDist: +Math.hypot(si.x - wrapD(T.s - sc), si.y - T.y).toFixed(1), seen: nSeen, bearingFromLook: +ang.toFixed(0), blockers: [...new Set(seen.filter((q) => !q.ok).map((q) => q.blocker || 'back-face'))], dbg: si.s.dbg };
      if (!si.cells.length) fail('S1', `${si.s.id} has no control cell positions`);
      else {
        if (near[0].d > NEAR_MAX) fail('S2', `${si.s.id} placed ${f1(near[0].d)} m (nearest control cell) from ${G.term} standing point; limit ${NEAR_MAX} m (station centre ${rec.centreDist} m from terminal)`);
        const nearSeen = seen.find((q) => q.id === near[0].c.id);
        if (!nearSeen.ok || nSeen < Math.ceil(si.cells.length / 2)) fail('S3', `${si.s.id} controls visible from ${G.term} standing point: ${nSeen}/${si.cells.length}, nearest ${nearSeen.ok ? 'visible' : 'hidden by ' + (nearSeen.blocker || 'back face')}`);
      }
      if (G.repair) {
        rec.repair = G.repair.map((id) => {
          const c = si.cells.find((q) => q.id === id), sn = seen.find((q) => q.id === id);
          if (!c) return null;
          const lv = { x: tst.x + tn[0], y: tst.y + tn[1] };
          const f2v = ((lv.x - c.x) * si.n[0] + (lv.y - c.y) * si.n[1]) / (Math.hypot(lv.x - c.x, lv.y - c.y) || 1);
          const bl2 = segBlock(lv.x, lv.y, c.x, c.y, own, SIGHT_H);
          return { id, found: true, legend: ((OPS.panelControls.record(id) || {}).legend) || null, visibleFromStand: sn.ok, hidden: sn.ok ? null : sn.blocker || 'back-face', visibleLeaving: f2v > 0.05 && !bl2, dist: +Math.hypot(c.x - tst.x, c.y - tst.y).toFixed(2), cell: [f1(c.x + sc), f1(c.y), f2(c.h)] };
        }).filter(Boolean);
      }
      return rec;
    });
    if (G.repair) {
      const all = [];
      for (const s of rep.stations) for (const q of s.repair || []) all.push(q);
      for (const id of G.repair) {
        const q = all.find((z) => z.id === id);
        if (!q || !q.found) fail('R1', `repair control ${id} not on any ${G.name} station`);
        else if (!q.visibleFromStand) fail('R2', `${id} not visible from ${G.term} standing point (${q.hidden}), ${q.dist} m away`);
        else if (!q.visibleLeaving) fail('R3', `${id} not visible when leaving the console (1 m behind the standing point)`);
      }
    }
    return rep;
  }

  for (const G of GROUPS) {
    try { out.rooms.push(checkRoom(G)); } catch (e) { out.fails.push(G.name + ': crashed ' + String(e.stack).split('\n').slice(0, 3).join(' | ')); out.rooms.push({ name: G.name, crashed: String(e.stack) }); }
  }
  // Note: A30 extension (all deck wings, not only service-group rooms): no placed control or terminal collider may stand in any room door's opening zone (1.9 m wide, 1.6 m to each side), and none may stand in the hall's clear centre strip.
  {
    const ctl = items.filter((o) => (o.tag === 'ops-controls' || o.tag === 'ops-ui') && o.hMax >= STEP_UP && (o.rho0 === undefined || Math.abs(o.rho0 - R) < 1.2));
    let nDoors = 0;
    for (const [key, W] of Object.entries(H.ring.wings)) {
      if (!W.deck) continue;
      const hy0 = Math.min(W.y0 + W.dir * W.hA, W.y0 + W.dir * W.hB), hy1 = Math.max(W.y0 + W.dir * W.hA, W.y0 + W.dir * W.hB), hm = (hy0 + hy1) / 2;
      for (const o of ctl) {
        const ca = Math.abs(o.ca === undefined ? 1 : o.ca), sa = Math.abs(o.sa === undefined ? 0 : o.sa), ex = o.type === 'circle' ? o.r : ca * o.hw + sa * o.hd, ey = o.type === 'circle' ? o.r : sa * o.hw + ca * o.hd;
        if (Math.abs(wrapD(o.s - W.entryS)) < 60 && o.y > Math.min(hy0, hy1) - 1.5 && o.y < Math.max(hy0, hy1) + 1.5 && Math.abs(o.y - hm) < 1.0 + ey) out.fails.push(`${key}: control collider ${o.tag}@${f1(o.s)},${f1(o.y)} stands in the hall centre strip`);
      }
      for (const r of W.rooms) {
        if (r.door === null || r.door === undefined) continue;
        nDoors++;
        const yHall = r.band === 'f' ? W.y0 + W.dir * W.hA : W.y0 + W.dir * W.hB, ya = Math.min(yHall - 1.6, yHall + 1.6), yb = Math.max(yHall - 1.6, yHall + 1.6);
        for (const o of ctl) {
          const ca = Math.abs(o.ca === undefined ? 1 : o.ca), sa = Math.abs(o.sa === undefined ? 0 : o.sa), ex = o.type === 'circle' ? o.r : ca * o.hw + sa * o.hd, ey = o.type === 'circle' ? o.r : sa * o.hw + ca * o.hd;
          if (Math.abs(wrapD(o.s - r.door)) < 0.95 + ex && o.y + ey > ya && o.y - ey < yb) out.fails.push(`${key}/${r.label}: door opening zone hit by ${o.tag}@${f1(o.s)},${f1(o.y)}`);
        }
      }
    }
    out.doorSweepAll = nDoors;
  }
  out.seconds = +((Date.now() - t0) / 1000).toFixed(1);

  if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(out.fails.length ? 1 : 0); }
  for (const r of out.rooms) {
    console.log('\n== ' + r.name + (r.crashed ? ' CRASHED' : ' (' + r.room + ')'));
    if (r.crashed || !r.terminal) { console.log(r.crashed || 'no data'); continue; }
    console.log(`room x ${r.rect.x.join('..')} y ${r.rect.y.join('..')} (x = s - room centre)  door x ${r.rect.door} inward ${r.rect.inw > 0 ? '+y' : '-y'}  threshold ${r.door.thr.join(',')} clr ${r.door.clrThr}  door w ${r.door.w}  opening blockers ${r.door.sweepBlockers.length ? r.door.sweepBlockers.join(' ') : 'none'}`);
    const v = r.doorView;
    console.log(`terminal ${r.terminal.id} (${r.terminal.role}) s=${f1(r.terminal.s)} y=${f1(r.terminal.y)} facing ${r.terminal.n.join(',')} stand ${r.terminal.stand.join(',')} clr ${r.terminal.standClr} screen ${r.terminal.screen.join(',')} h ${r.terminal.screenH}`);
    console.log(`  door view: dist ${f1(v.dist)} m, bearing ${f1(v.bearing)} deg (limit +-${FOV_HALF}), front-dot ${f2(v.frontDot)}, elev ${f1(v.elev)} deg, screen ${f1(v.screenPx)} px wide, label ${f1(v.labelPx)} px, blocked ${v.blocked || 'no'} => ${v.visible ? 'VISIBLE' : 'NOT VISIBLE'}`);
    for (const d of r.docViews) console.log('  doc ' + (d.placed === false ? d.id + ' unplaced' : d.bearing === undefined ? `${d.id} is in room ${d.room}` : `${d.id} from door: dist ${f1(d.dist)} bearing ${f1(d.bearing)} front ${f2(d.frontDot)} blocked ${d.blocked || 'no'}`));
    for (const d of r.docs) console.log(`  group member ${d.id} (${d.role}) s=${d.s} y=${d.y}: ${d.toTermCentre} m from terminal centre, ${d.toTermStand} m stand-to-stand`);
    for (const s of r.stations) {
      console.log(`  station ${s.id} s=${s.s} y=${s.y} facing ${s.n.join(',')} cells ${s.cells} rows ${s.cols}: nearest cell ${s.nearest} m, farthest ${s.farthest} m from terminal stand, centre ${s.centreDist} m, stand-to-stand ${s.standDist} m, cells visible ${s.seen}/${s.cells}, nearest bearing ${s.bearingFromLook} deg off look direction${s.blockers.length ? ', hidden by ' + s.blockers.join(' ') : ''}`);
      for (const q of s.repair || []) console.log(`    repair ${q.id}${q.legend ? ' [' + q.legend + ']' : ''}: ${q.found ? `${q.dist} m, cell (${q.cell.join(',')}) visible from stand ${q.visibleFromStand ? 'yes' : 'NO (' + q.hidden + ')'}, leaving ${q.visibleLeaving ? 'yes' : 'NO'}` : 'not found'}`);
    }
    for (const l of r.lanes) console.log(`  lane ${pad(l.name, 52)} clearance ${l.clearance} ${l.ok ? 'ok  walk ' + l.len + ' m (straight ' + l.straight + ')' : 'BLOCKED ' + l.why}`);
    for (const w of r.warns) console.log('  WARN ' + w);
    for (const f of r.fails) console.log('  FAIL ' + f);
    if (!r.fails.length) console.log('  PASS');
    for (const s of r.stations) if (r.fails.some((f) => f.includes(s.id))) { const c = {}; for (const d of s.dbg || []) c[d] = (c[d] || 0) + 1; console.log(`  dbg ${s.id}: ${s.dbg ? JSON.stringify(c) : 'none'}`); }
  }
  console.log(`\nall-wing door sweep: ${out.doorSweepAll} room doors checked`);
  console.log(`\n${out.fails.length ? 'FAILED' : 'PASSED'}: ${out.fails.length} failure(s) in ${out.seconds} s`);
  for (const f of out.fails) console.log(' - ' + f);
  process.exit(out.fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(2); });
