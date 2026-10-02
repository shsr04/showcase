#!/usr/bin/env node
'use strict';
// Note: no-browser walk proof for the physical below-deck level lifts (61-level-lifts.js).
// Note: Usage: node scripts/guided-level-lift-walk-check.cjs [--json] [--mutate=hole|opendoor|norestore|nocall|nolabels|oldground|polishleaf|flatliner|buffer|bufferhigh [--full]].
// Note: Exit 0 = all PASS, 1 = any FAIL (a mutant: killed in its target groups), 3 = time budget exceeded or mutant not killed in its target groups, 2 = bad usage/crash.
// Note: the real geometry, ops plant and 08-physics capsule run headless (scripts/lib/walkgrid.cjs); cars are posed from the real lift machine, which this check sets directly (hold()) for deterministic stops.
// Warning: evidence class is simulation + geometric; no render, no browser. The ride (A5) uses the real controller via the cab button.
// Attention: --mutate=hole removes the 'level-lift-cars' ground and must FAIL; --mutate=opendoor forces the level door collider open and must FAIL A3; --mutate=norestore drops the car re-pose on load and must FAIL A7; --mutate=nocall drops the docked-landing call memory and must FAIL A8; --mutate=nolabels drops the cab stencil text and must FAIL A9; --mutate=oldground restores the old teleport (no attach id, the ring deck wins near the shaft) and must FAIL A7 within the first and last 0.6 m; --mutate=polishleaf|flatliner|buffer feed the A9 render-data assertions the old values (polished door leaf, one flat bright liner colour, pit buffer through the cab floor) and must FAIL A9.
const { boot } = require('./lib/walkgrid.cjs');
const mut = require('./lib/mutate.cjs');

const JSON_OUT = process.argv.includes('--json');
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
// Note: an unknown mutant name must not run unmutated and pass (F-routes-9).
// Note: rm16-M2/F1 mutant contract of lib/mutate.cjs: killed = exit 1 + MUTANT-KILLED line, survived or wrong group = exit 3, unknown name or crash = exit 2.
const KNOWN = ['hole', 'opendoor', 'norestore', 'nocall', 'nolabels', 'oldground', 'polishleaf', 'flatliner', 'buffer', 'bufferhigh'];
if (process.argv.some((a) => a === '--mutate' || (a.startsWith('--mutate') && !a.startsWith('--mutate=')))) mut.broken('(none)', 'use --mutate=<name>');
if (process.argv.some((a) => a === '--mutate=') ) mut.unknown('', KNOWN);
if (MUTATE && !KNOWN.includes(MUTATE)) mut.unknown(MUTATE, KNOWN);
// Note: a mutant runs only the assertion groups it must kill (target groups), and must fail in one of them: hole (no ground) A2 grid + A4 level landing + A5 ride; the others as named in the Attention line. --full runs every group under the mutant (about as long as the plain run).
const TARGET = { hole: ['A2', 'A4', 'A5'], opendoor: ['A3'], norestore: ['A7'], nocall: ['A8'], nolabels: ['A9'], oldground: ['A7'], polishleaf: ['A9'], flatliner: ['A9'], buffer: ['A9'], bufferhigh: ['A9'] };
const FULL = process.argv.includes('--full');
const on = (g) => !MUTATE || FULL || TARGET[MUTATE].includes(g);
// Note: wall-time budget = min(WALK_BUDGET_S or 170 s plain / 90 s mutant, GUIDED_DEADLINE_S set by the runner to its kill time minus 10 s); an overrun exits 3 with a message, never a silent runner kill.
const DEADLINE_S = Number(process.env.GUIDED_DEADLINE_S);
const BUDGET_MS = Math.min(Number(process.env.WALK_BUDGET_S) || (MUTATE && !FULL ? 90 : 170), DEADLINE_S > 0 ? DEADLINE_S : Infinity) * 1000;
const T0 = Date.now();
let lastId = 'boot';
// Note: rm16-W1 the budget is checked at frames, at every plan call and by a 1 s watchdog timer (boot and other await points), so a stall before the first frame still ends with this message.
function budgetStop(where) {
  if (Date.now() - T0 <= BUDGET_MS) return;
  console.log('BUDGET exceeded: ' + ((Date.now() - T0) / 1000).toFixed(0) + ' s > ' + BUDGET_MS / 1000 + ' s at ' + where + ' after ' + lastId + (MUTATE ? ' (mutant ' + MUTATE + ' did not finish its target groups ' + TARGET[MUTATE].join(',') + ')' : '') + '; not a verdict');
  process.exit(3);
}
setInterval(() => budgetStop('watchdog'), 1000).unref();
const results = [];
const record = (id, title, pass, detail = []) => { lastId = id; results.push({ id, title, pass: !!pass, detail }); };
const f2 = (v) => (+v).toFixed(2);

async function main() {
  const W = await boot({ extra: ['61-level-lifts.js'] });
  budgetStop('boot');
  const H = W.H, O = W.O, P = H.player, C = H.C, R = C.R_FLOOR, D = C.LEVEL_RIDE_D, RL = R + D;
  const bootErr = H.errors.slice(0, 5).map(String);
  const rows = C.LEVEL_LIFTS.map((row) => ({ row, key: 'level_' + row.id, sh: H.ring.shafts[row.ringKey] }));
  const sub = (id) => results.filter((r) => r.id.startsWith(id));

  // ---------------------------------------------------------------- mutations
  if (MUTATE === 'hole') H.phys.removeGround('level-lift-cars');
  if (MUTATE === 'nocall') for (const l of H.opsBind.lifts) if (l.level) Object.defineProperty(l, 'hereCall', { get: () => -Infinity, set() {} });
  if (MUTATE === 'nolabels') H.ringKit.text = () => {};
  if (MUTATE === 'oldground') { const tp = P.teleport; P.teleport = (pos, look) => tp(pos, look); }
  if (MUTATE === 'opendoor') for (const d of H.phys.doors) if (/^level-lift-.*-level$/.test(d.id)) d.isOpen = () => true;

  // ---------------------------------------------------------------- machine fixtures
  let hold = null;
  const origFrame = W.frame.bind(W);
  W.frame = (dt, fwd) => {
    budgetStop('frame');
    if (hold) hold(); origFrame(dt, fwd);
  };
  const origPlan = W.plan.bind(W);
  W.plan = (...a) => { budgetStop('plan'); return origPlan(...a); };
  const mach = (k) => H.opsBind.lift.get(k);
  // Note: car parked at 'deck'|'level'; landing doors per-end open flags; car door open flag.
  function park(k, at, o = {}) {
    const L = mach(k), x = at === 'deck' ? 0 : D, cd = o.car === undefined ? 1 : o.car;
    const set = () => {
      Object.assign(L.m, { x, v: 0, a: 0, tq: 0, brake: 1, door: cd, ring: o.deck === undefined ? cd : o.deck, hub: o.level === undefined ? cd : o.level });
      Object.assign(L.m.cmd, { door: cd ? 'open' : 'close', brake: 'applied', torque: 0 });
      L.target = 'none';
    };
    set(); H.levelLifts.poseNow();
    return set;
  }
  const doorOf = (id, end) => H.phys.doors.find((d) => d.id === 'level-lift-' + id + '-' + end);
  const cabPt = (sh, rho) => ({ s: sh.sCab, y: sh.yc, rho });
  const legWalk = (from, to, o = {}) => {
    W.place(from, o.yaw || 0);
    const pl = W.plan(from, to, Object.assign({ cell: 0.2, tol: 0.3, yBand: [from.y - 4, from.y + 4] }, o.plan || {}));
    if (!pl.ok) return { ok: false, why: 'plan: ' + pl.reason + (pl.nearest ? ' nearest ' + JSON.stringify(pl.nearest) : '') };
    const w = W.walk(pl.points, { maxSec: 60, tol: 0.3 });
    return { ok: w.ok, w, why: w.ok ? '' : 'walk: stalls=' + JSON.stringify(w.stalls) + ' falls=' + w.falls + ' end=' + JSON.stringify(w.end) };
  };
  const insideOf = (k) => H.levelLifts.get(k).inside;
  const nearCab = (sh, rho) => { const c = W.cur(); return Math.abs(W.wrap(c.s - sh.sCab)) < 0.5 && Math.abs(c.y - sh.yc) < 0.5 && Math.abs(c.rho - rho) < 0.3; };

  // ---------------------------------------------------------------- A1 deck landing -> cab
  if (on('A1')) for (const { row, key, sh } of rows) {
    hold = park(key, 'deck');
    const r = legWalk(sh.stand.deck, cabPt(sh, R));
    const ins = insideOf(key), ok = r.ok && ins && nearCab(sh, R) && P.grounded;
    record('A1.' + row.id, 'deck landing -> cab centre (car at deck, doors open)', ok, ok ? [] : [r.why, 'inside=' + ins + ' end=' + JSON.stringify(W.cur()) + ' grounded=' + P.grounded]);
  }

  // ---------------------------------------------------------------- A2 grid scan (0.1 m cells), car at deck and car at level
  if (on('A2')) for (const { row, key, sh } of rows) {
    const bad = [];
    const cells = (s0, s1, y0, y1) => { const out = []; for (let s = s0; s <= s1 + 1e-9; s += 0.1) for (let y = y0; y <= y1 + 1e-9; y += 0.1) out.push({ s, y }); return out; };
    for (const at of ['deck', 'level']) {
      hold = park(key, at); hold();
      const rho = at === 'deck' ? R : RL, uLand = at === 'deck' ? [13.0, 14.4] : [12.0, 14.6];
      const reg = cells(sh.sP + uLand[0], sh.sP + uLand[1], sh.yc - 3, sh.yc + 3);
      const col = cells(sh.sCab - 1.1, sh.sCab + 1.1, sh.yc - 1.1, sh.yc + 1.1);
      const grid = new Map(), key2 = (c) => Math.round(c.s * 10) + ',' + Math.round(c.y * 10);
      for (const c of reg.concat(col)) { const g = W.free(c.s + 1e-4, c.y + 1e-4, rho); grid.set(key2(c), g ? g.rho : null); }
      // Note: the cab floor must exist at its own stop: the interior (|ds|,|dy| <= 0.5: the cab walls start 0.95 m out and the capsule is 0.36 m wide) is walkable at the stop rho; landing strip centre line too.
      let missing = 0, firstMiss = null;
      for (const c of cells(sh.sCab - 0.5, sh.sCab + 0.5, sh.yc - 0.5, sh.yc + 0.5)) { if (grid.get(key2(c)) === null || grid.get(key2(c)) === undefined) { missing++; firstMiss = firstMiss || c; } }
      if (missing) bad.push(at + ': cab floor missing in ' + missing + ' interior cells, first s=' + f2(firstMiss.s) + ' y=' + f2(firstMiss.y) + ' rho=' + f2(rho));
      let gapC = 0, firstGap = null, why = '';
      for (let s = at === 'deck' ? sh.stand.deck.s : sh.stand.level.s; s <= sh.sCab + 0.5 + 1e-9; s += 0.1) { const g = W.free(s + 1e-4, sh.yc, rho); if (!g) { gapC++; firstGap = firstGap || s; why = why || ('ground=' + JSON.stringify(W.ground(s + 1e-4, sh.yc, rho)) + ' collider=' + ((W.blockedByColliders(s + 1e-4, sh.yc, rho, false) || {}).id || (W.blockedByColliders(s + 1e-4, sh.yc, rho, false) ? 'box' : 'none')) + ' wall=' + W.blockedByWalls(s + 1e-4, sh.yc, rho)); } }
      // Note: the strip start (deck u 13.0) lies inside the stair-head rail margin (rail box at u ~12.5 + capsule), so the centre line starts at the stand point.
      if (gapC) bad.push(at + ': centre line (stand point -> cab) has ' + gapC + ' unwalkable cells, first s=' + f2(firstGap) + ' y=' + f2(sh.yc) + ' rho=' + f2(rho) + ' (' + why + ')');
      // Note: no rho jump > 0.2 m between 4-neighbours that are both walkable.
      let jumps = 0, firstJ = null;
      for (const c of reg.concat(col)) {
        const a = grid.get(key2(c)); if (a == null) continue;
        for (const [ds, dy] of [[0.1, 0], [0, 0.1]]) { const b = grid.get(key2({ s: c.s + ds, y: c.y + dy })); if (b != null && Math.abs(a - b) > 0.2 + 1e-9) { jumps++; firstJ = firstJ || { c, a, b }; } }
      }
      if (jumps) bad.push(at + ': ' + jumps + ' neighbour rho jumps > 0.2 m, first s=' + f2(firstJ.c.s) + ' y=' + f2(firstJ.c.y) + ' rho ' + f2(firstJ.a) + ' vs ' + f2(firstJ.b));
      // Note: a hole = walkable cell next to a cell with no ground that is neither a wall nor a collider, inside the strip centre band (|d| < 1.2) up to the cab; the doorway side walls count as walls.
      let holes = 0, firstH = null;
      for (const c of reg.concat(col)) {
        if (Math.abs(c.y - sh.yc) > 1.2 || c.s < sh.sP + uLand[0] + 0.1) continue;
        const a = grid.get(key2(c)); if (a == null) continue;
        for (const [ds, dy] of [[0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]]) {
          const n = { s: c.s + ds, y: c.y + dy };
          if (grid.get(key2(n)) !== null) continue;
          const gr = W.ground(n.s + 1e-4, n.y + 1e-4, rho);
          if (gr) continue;
          if (W.blockedByColliders(n.s, n.y, rho, true) || W.blockedByWalls(n.s, n.y, rho)) continue;
          holes++; firstH = firstH || { c, n };
        }
      }
      if (holes) bad.push(at + ': ' + holes + ' open edges (walkable next to ground-less, unblocked cell), first walkable s=' + f2(firstH.c.s) + ' y=' + f2(firstH.c.y) + ' -> hole s=' + f2(firstH.n.s) + ' y=' + f2(firstH.n.y) + ' rho=' + f2(rho));
    }
    record('A2.' + row.id, 'grid scan 0.1 m (cab column +-1.1 m, both landing strips), car at deck and at level: cab floor, centre line, steps <= 0.2 m, no open edges', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A3 closed doors / car away
  const pushIn = (from, secs) => {
    W.place(from, 0);
    const tr = { maxS: -Infinity, ungrounded: 0, minRho: Infinity, maxRho: -Infinity };
    for (let i = 0; i < secs * 60; i++) {
      W.frame(1 / 60, true);
      const c = W.cur(); tr.maxS = Math.max(tr.maxS, W.wrap(c.s - from.s)); tr.minRho = Math.min(tr.minRho, c.rho); tr.maxRho = Math.max(tr.maxRho, c.rho);
      if (!P.grounded) tr.ungrounded++;
    }
    tr.end = W.cur();
    return tr;
  };
  if (on('A3')) for (const { row, key, sh } of rows) {
    const bad = [];
    const scen = [
      { name: 'deck door closed, car at level', end: 'deck', at: 'level', o: { car: 0, deck: 0, hub: 0 }, from: sh.stand.deck, rho: R },
      { name: 'level door closed, car at deck', end: 'level', at: 'deck', o: { car: 0, deck: 0, hub: 0 }, from: sh.stand.level, rho: RL },
      { name: 'deck door forced open, car at level', end: 'deck', at: 'level', o: { car: 0, deck: 1, hub: 0 }, from: sh.stand.deck, rho: R },
      { name: 'level door forced open, car at deck', end: 'level', at: 'deck', o: { car: 0, deck: 0, hub: 1 }, from: sh.stand.level, rho: RL },
    ];
    for (const sc of scen) {
      hold = park(key, sc.at, sc.o); hold(); for (let i = 0; i < 5; i++) W.frame(1 / 60, false);
      const d = doorOf(row.id, sc.end), rho = sc.rho;
      if (!d) { bad.push(sc.name + ': no door collider level-lift-' + row.id + '-' + sc.end); continue; }
      const open = !!d.isOpen();
      if (open) bad.push(sc.name + ': door collider isOpen=true with the car away');
      // Note: the doorway cell on the centre line 0.5 m in front of the door must be blocked for a planner that treats closed doors as solid.
      const plane = W.free(sh.sDoor, sh.yc, rho, true);
      if (plane) bad.push(sc.name + ': door plane cell s=' + f2(sh.sDoor) + ' y=' + f2(sh.yc) + ' rho=' + f2(rho) + ' walkable with closedDoors=true');
      const tr = pushIn(sc.from, 5);
      // Note: the capsule centre must stay in front of the door plane (sDoor - 0.06 - radius 0.36 = sDoor - 0.42, tolerance 0.1).
      const lim = sh.sDoor - sc.from.s - 0.06 - 0.3;
      if (tr.maxS > lim) bad.push(sc.name + ': walked ' + f2(tr.maxS) + ' m toward the shaft, limit ' + f2(lim) + ' (end s=' + f2(tr.end.s) + ' door s=' + f2(sh.sDoor) + ')');
      if (tr.ungrounded > 20) bad.push(sc.name + ': ' + tr.ungrounded + ' airborne frames (fell), end rho=' + f2(tr.end.rho));
      if (Math.abs(tr.end.rho - rho) > 0.5) bad.push(sc.name + ': end rho ' + f2(tr.end.rho) + ' vs landing ' + f2(rho));
    }
    record('A3.' + row.id, 'car away / doors closed or forced open: doorway blocked, nobody falls into the shaft (4 cases)', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A4 level landing: stair foot -> cab and back
  if (on('A4')) for (const { row, key, sh } of rows) {
    hold = park(key, 'level');
    const bad = [];
    // Note: the level floor along the centre line from the stair foot (u 9) to the cab centre has ground at every 0.1 m with steps <= 0.2 m.
    let prev = null, holes = 0, first = null;
    for (let s = sh.sP + 9; s <= sh.sCab + 1e-9; s += 0.1) {
      const g = W.ground(s + 1e-4, sh.yc, RL);
      if (!g || Math.abs(g.rho - RL) > 0.2 || (prev !== null && Math.abs(g.rho - prev) > 0.2)) { holes++; first = first || { s, g }; }
      prev = g ? g.rho : null;
    }
    if (holes) bad.push('centre line u 9..cab: ' + holes + ' bad cells, first s=' + f2(first.s) + ' y=' + f2(sh.yc) + ' ground=' + (first.g ? f2(first.g.rho) + ' ' + first.g.id : 'none'));
    const a = legWalk(sh.stand.level, cabPt(sh, RL));
    const ins = insideOf(key);
    if (!(a.ok && ins && nearCab(sh, RL) && P.grounded)) bad.push('in: ' + a.why + ' inside=' + ins + ' end=' + JSON.stringify(W.cur()));
    const b = legWalk(cabPt(sh, RL), sh.stand.level);
    if (!b.ok || insideOf(key)) bad.push('out: ' + b.why + ' inside=' + insideOf(key) + ' end=' + JSON.stringify(W.cur()));
    record('A4.' + row.id, 'level landing: stair foot (u 9) -> cab and back out (car at level, doors open)', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A5 ride deck -> level with the real controller, then out
  if (on('A5')) for (const { row, key, sh } of rows) {
    const bad = [];
    const L = mach(key);
    hold = park(key, 'deck'); hold();
    W.place(cabPt(sh, R), 0);
    hold = null;
    const aid = 'platform-level-' + row.id;
    const stat = { frames: 0, ungrounded: 0, maxDrho: 0, detached: 0, moving: 0, vmax: 0 };
    const press = H.opsBind.lift.press('transport.' + key + '.cab.button_level', { by: 'player' });
    let docked = false;
    for (let f = 0; f < 60 * 150 && !docked; f++) {
      W.frame(1 / 60, false); stat.frames++;
      const g = H.levelLifts.get(key), c = W.cur();
      if (!P.grounded) stat.ungrounded++;
      if (g.state === 'riding' || Math.abs(L.m.v) > 0.01) {
        stat.moving++; stat.vmax = Math.max(stat.vmax, Math.abs(L.m.v));
        stat.maxDrho = Math.max(stat.maxDrho, Math.abs(c.rho - g.cabRho));
        if (P.attached !== aid) stat.detached++;
      }
      if (g.at === 'level' && g.state === 'docked' && g.door > 0.9) docked = true;
    }
    if (!stat.moving) bad.push('car never moved (press result ' + JSON.stringify(press) + ', target=' + L.target + ', x=' + f2(L.m.x) + ', supply=' + L.m.supply + ')');
    if (!docked) bad.push('car did not dock at the level with open doors within 150 s: x=' + f2(L.m.x) + ' door=' + f2(L.m.door));
    if (stat.ungrounded > 3) bad.push(stat.ungrounded + ' ungrounded frames during the ride');
    if (stat.maxDrho > 0.05) bad.push('rider rho deviated ' + f2(stat.maxDrho) + ' m from the cab floor (limit 0.05)');
    if (stat.detached) bad.push('detached from ' + aid + ' for ' + stat.detached + ' moving frames');
    for (let i = 0; i < 60; i++) W.frame(1 / 60, false);
    if (docked && !(nearCab(sh, RL) && P.grounded)) bad.push('not standing on the cab floor at the level: ' + JSON.stringify(W.cur()));
    if (docked) {
      hold = park(key, 'level');
      const out = legWalk(cabPt(sh, RL), sh.stand.level);
      if (!out.ok) bad.push('walk out to the level stand point: ' + out.why);
    }
    hold = null;
    record('A5.' + row.id, 'ride deck -> level (real controller, ' + f2(stat.vmax) + ' m/s peak, ' + f2(stat.frames / 60) + ' s), then out to the level landing', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A6 stairs and pit still valid
  if (on('A6')) for (const { row, key, sh } of rows) {
    hold = park(key, 'deck', { car: 0, deck: 0, hub: 0 });
    const from = { s: sh.sP - 9.4, y: sh.yc, rho: R }, to = { s: sh.sP + 12, y: sh.yc, rho: RL };
    const r = legWalk(from, to, { plan: { goalRho: RL, tol: 0.5 } });
    const c = W.cur();
    const ok = r.ok && c.rho > RL - 0.4 && P.grounded;
    record('A6.' + row.id, 'stairs from deck head (u -9.4) down to the landing (u 12), car doors closed', ok, ok ? [] : [r.why, 'end=' + JSON.stringify(c) + ' grounded=' + P.grounded]);
  }

  // ---------------------------------------------------------------- A7 RR-1: save at ride progress p (both directions, whole ride incl. first and last EDGE m), restore, rider resumes aboard the moving car
  // Note: save points per ride as distance travelled: the first and last EDGE m (C-033 AC4, E-035) plus the middle; same table for all lifts and both directions.
  const EDGE = 0.6, SAVE_P = [0.05, 0.2, 0.4, 0.55, null, D - 0.55, D - 0.4, D - 0.2, D - 0.05].map((p) => (p === null ? D / 2 : p));
  if (on('A7')) for (const { row, key, sh } of rows) {
    const bad = [], L = mach(key), aid = 'platform-level-' + row.id;
    let n = 0;
    for (const dir of ['down', 'up']) {
      const startAt = dir === 'down' ? 'deck' : 'level', endAt = dir === 'down' ? 'level' : 'deck';
      const rhoS = dir === 'down' ? R : RL, rhoE = dir === 'down' ? RL : R;
      const prog = () => (dir === 'down' ? L.m.x : D - L.m.x);
      hold = park(key, startAt); hold();
      W.place(cabPt(sh, rhoS), 0);
      hold = null;
      for (let i = 0; i < 30; i++) W.frame(1 / 60, false);
      H.opsBind.lift.press('transport.' + key + '.cab.button_' + (dir === 'down' ? 'level' : 'deck'), { by: 'player' });
      // Note: one ride, a snapshot (machine save and pose) at the first frame at or past each save point.
      const snaps = [];
      for (let f = 0, k = 0; f < 60 * 80 && k < SAVE_P.length; f++) {
        W.frame(1 / 60, false);
        if (prog() >= SAVE_P[k]) snaps.push({ p: SAVE_P[k], lsave: H.opsBind.lift.save(), pose: H.phys.poseState(), x: L.m.x, v: L.m.v, st: H.levelLifts.get(key).state }), k++;
      }
      if (snaps.length !== SAVE_P.length) bad.push(dir + ': ride reached only ' + snaps.length + ' of ' + SAVE_P.length + ' save points (x=' + f2(L.m.x) + ')');
      for (const sn of snaps) {
        n++;
        const tag = dir + ' p=' + f2(sn.p) + ' (x ' + f2(sn.x) + ' v ' + f2(sn.v) + '): ', mark = bad.length;
        const riding = sn.st === 'riding';
        if (riding && (!sn.pose.platform || sn.pose.platform.id !== aid)) bad.push(tag + 'saved pose is not attached to ' + aid + ': ' + JSON.stringify(sn.pose.platform));
        // Note: a fresh boot: machine docked at the deck with closed doors, the player elsewhere; then the save is loaded and the pose restored (as 99-main placeStart does).
        hold = null;
        Object.assign(L.m, { x: 0, v: 0, a: 0, tq: 0, brake: 1, door: 0, ring: 0, hub: 0 }); Object.assign(L.m.cmd, { door: 'close', brake: 'applied', torque: 0 }); L.target = 'none'; H.levelLifts.poseNow();
        W.place({ s: sh.sCab - 30, y: sh.yc, rho: R }, 0);
        for (let i = 0; i < 5; i++) W.frame(1 / 60, false);
        // Note: the norestore mutant blinds the car re-pose only while the save loads (the other fixtures need poseNow).
        const poseKeep = H.levelLifts.poseNow;
        if (MUTATE === 'norestore') H.levelLifts.poseNow = () => {};
        H.opsBind.lift.load(sn.lsave);
        H.levelLifts.poseNow = poseKeep;
        const why = H.phys.restorePose(sn.pose);
        if (why) bad.push(tag + 'restorePose: ' + why);
        if (riding && P.attached !== aid) bad.push(tag + 'not attached to ' + aid + ' after restore (attached=' + P.attached + ')');
        if (Math.abs(L.m.x - sn.x) > 0.05) bad.push(tag + 'machine x ' + f2(L.m.x) + ' vs saved ' + f2(sn.x));
        const rhoNow = () => W.cur().rho, carRho = () => H.levelLifts.get(key).cabRho;
        for (let i = 0; i < 120; i++) W.frame(1 / 60, false);
        if ((H.levelLifts.get(key).state === 'riding' && P.attached !== aid) || !P.grounded || Math.abs(rhoNow() - carRho()) > 0.05) bad.push(tag + '2 s after restore: attached=' + P.attached + ' grounded=' + P.grounded + ' rho ' + f2(rhoNow()) + ' vs car ' + f2(carRho()));
        // Note: the ride must still finish: the rider arrives at the far landing with the doors open.
        let docked = false;
        for (let f = 0; f < 60 * 150 && !docked; f++) { W.frame(1 / 60, false); const h = H.levelLifts.get(key); if (h.at === endAt && h.state === 'docked' && h.door > 0.9) docked = true; }
        // Note: a docked car no longer carries the rider (attach follows the riding state), so the rider must stand on the cab floor.
        for (let i = 0; i < 30; i++) W.frame(1 / 60, false);
        if (!docked || !P.grounded || !nearCab(sh, rhoE)) bad.push(tag + 'ride after restore did not finish on the cab floor at the ' + endAt + ': docked=' + docked + ' grounded=' + P.grounded + ' at ' + JSON.stringify(W.cur()));
        if (bad.length > mark && bad.length > 12) break;
      }
    }
    record('A7.' + row.id, 'RR-1: save at ' + SAVE_P.length + ' points of the ride, down and up (first and last ' + EDGE + ' m included), restore: restorePose is valid, rider aboard the moving car, ride finishes', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A8 RC-S8: a call at the docked landing opens the doors for a caller who is not yet in the presence zone
  if (on('A8')) for (const { row, key, sh } of rows) {
    const bad = [], L = mach(key);
    for (const end of ['deck', 'level']) {
      hold = null;
      Object.assign(L.m, { x: end === 'deck' ? 0 : D, v: 0, a: 0, tq: 0, brake: 1, door: 0, ring: 0, hub: 0 }); Object.assign(L.m.cmd, { door: 'close', brake: 'applied', torque: 0 }); L.target = 'none'; H.levelLifts.poseNow();
      W.place({ s: sh.sCab - 40, y: sh.yc, rho: R }, 0);
      for (let i = 0; i < 180; i++) W.frame(1 / 60, false);
      if (L.m.door > 0.01) bad.push(end + ': doors not closed before the call (nobody waiting): door=' + f2(L.m.door));
      const r = H.opsBind.lift.press('transport.' + key + '.landing_' + end + '.call_button', { by: 'player' });
      if (!r || r.status !== 'delivered') bad.push(end + ': call button press not delivered: ' + JSON.stringify(r && r.status));
      let open = -1, maxDoor = 0;
      for (let f = 0; f < 60 * 12; f++) { W.frame(1 / 60, false); maxDoor = Math.max(maxDoor, L.m.door); if (L.m.door > 0.9 && open < 0) open = f / 60; }
      if (open < 0) bad.push(end + ': doors never opened within 12 s of the call (max door ' + f2(maxDoor) + ')');
      for (let i = 0; i < 60 * 40; i++) W.frame(1 / 60, false);
      if (L.m.door > 0.01) bad.push(end + ': doors did not close again 40 s after the call (door=' + f2(L.m.door) + ')');
    }
    record('A8.' + row.id, 'RC-S8: call button at the docked landing (deck and level): doors open within 12 s, close again when nobody comes', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A9 RC-S10: the cab interior is lit and labelled (source data: the cab mesh drawn into a recording builder; no render)
  if (on('A9')) {
    const bad = [], seen = { boxes: [], quads: [], texts: [] };
    class Rec {
      constructor() { this.m = null; this.c = 0; }
      setColor(c) { this.c = c; return this; }
      setMat(metal, emis, pat, flags) { this.m = { c: this.c, metal, emis, pat, flags }; return this; }
      box(c, h) { seen.boxes.push(this.m && Object.assign({}, this.m, { ctr: c, half: h })); }
      quad() { seen.quads.push(this.m); }
      tube() {}
      pushTransform() {} popTransform() {}
      upload() { return {}; }
    }
    const kept = H.ringKit.text;
    H.ringKit.text = (mb, str, ...rest) => { seen.texts.push(str); return kept.call(H.ringKit, mb, str, ...rest); };
    H.levelLifts.buildCabWith(Rec);
    H.ringKit.text = kept;
    // ---- RC16-stillsjudge-9: render data of the door leaf, the liner contrast and the pit buffer
    const lum = (c) => (0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)) / 255;
    const cabBoxes = seen.boxes.slice();
    seen.boxes = []; H.levelLifts.leafWith(Rec);
    const leafBoxes = seen.boxes; seen.boxes = [];
    const leaf = leafBoxes[0];
    if (MUTATE === 'polishleaf' && leaf) leaf.metal = 0.85;
    if (!leaf || !(leaf.metal <= 0.5)) bad.push('door leaf panel metal ' + (leaf && leaf.metal) + ' (> 0.5 renders near black in the unlit shaft)');
    const lit = cabBoxes.filter((m) => m && m.pat === 0 && m.metal <= 0.2 && m.emis >= 0.4 && m.emis < 0.9);
    if (MUTATE === 'flatliner') for (const m of lit) m.c = 0xe9e4d8;
    const colours = new Set(lit.map((m) => m.c));
    if (colours.size < 2) bad.push('lit liner has ' + colours.size + ' colour(s): a single flat colour reads as a bright void (need wall + trim)');
    const wall = lit.length ? lit.reduce((a, m) => (lum(m.c) > lum(a.c) ? m : a)) : null;
    if (wall && lum(wall.c) > 0.8) bad.push('brightest liner colour ' + wall.c.toString(16) + ' luminance ' + lum(wall.c).toFixed(2) + ' > 0.80 (washes out)');
    {
      H.levelLifts.shaftWith(Rec);
      const pit = seen.boxes.filter((m) => m && m.c === 0xe0b000);
      if (MUTATE === 'buffer') for (const m of pit) m.ctr = [m.ctr[0], 0.12, m.ctr[2]];
      if (!pit.length) bad.push('no pit buffer boxes in the shaft fittings');
      // Note: RC17-world-3: the box centres are in the buffer frame, which stands pitBuffer.lift above the level floor; the bound is tested in world height (<= 0.001 m above the floor), and the message prints that height.
      if (MUTATE === 'bufferhigh') for (const m of pit) m.ctr = [m.ctr[0], 0.01 - m.half[1], m.ctr[2]];
      const lift = H.levelLifts.pitBuffer && H.levelLifts.pitBuffer.lift;
      if (!(lift >= 0)) bad.push('H.levelLifts.pitBuffer.lift missing: the buffer frame height above the floor is not part of the model');
      else for (const m of pit) if (lift + m.ctr[1] + m.half[1] > 0.001) bad.push('pit buffer top at ' + (lift + m.ctr[1] + m.half[1]).toFixed(3) + ' m above the level floor (frame ' + lift + ' m + local ' + (m.ctr[1] + m.half[1]).toFixed(3) + '); must stay at or below the cab floor line 0.000');
    }
    const lamp = cabBoxes.filter((m) => m && m.emis >= 0.9 && m.pat === 0);
    if (!lamp.length) bad.push('no always-on lamp material (emissive >= 0.9, flat) in the cab mesh');
    const liner = cabBoxes.filter((m) => m && m.pat === 0 && m.metal <= 0.2 && m.emis >= 0.4);
    if (liner.length < 7) bad.push('lit matt liner boxes: ' + liner.length + ' (need back, two sides, front pieces, ceiling-facing set >= 7)');
    const want = ['deck', 'level', 'deck', 'level'];
    if (JSON.stringify(seen.texts.slice().sort()) !== JSON.stringify(want.slice().sort())) bad.push('cab labels ' + JSON.stringify(seen.texts) + ' vs wanted one per landing for the car panel and for the indicator rows ' + JSON.stringify(want));
    if (seen.quads.length < 40) bad.push('label glyph quads: ' + seen.quads.length + ' (need >= 40)');
    if (seen.quads.some((m) => !m || !(m.emis > 0))) bad.push('label ink is not emissive in some quads');
    record('A9', 'RC-S10: cab interior lit (always-on lamp, lit matt liner) and labelled (car panel buttons and indicator rows)', !bad.length, bad);
  }

  // ---------------------------------------------------------------- A10 RR-8: the call station plates are published for the wall-label overlap audit
  if (on('A10')) {
    const bad = [], sg = H.levelLifts.signage();
    if (sg.length !== 2 * rows.length) bad.push('signage entries ' + sg.length + ' vs ' + 2 * rows.length);
    for (const e of sg) {
      const fin = (v) => v.length === 3 && v.every(Number.isFinite);
      if (!fin(e.centre) || !fin(e.normal) || !fin(e.along) || !fin(e.up) || !(e.w > 0) || !(e.h > 0)) bad.push(e.control + ': non-finite rectangle');
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      if (Math.abs(dot(e.normal, e.along)) > 1e-6 || Math.abs(dot(e.normal, e.up)) > 1e-6 || Math.abs(dot(e.along, e.up)) > 1e-6) bad.push(e.control + ': axes are not orthogonal');
    }
    record('A10', 'RR-8: levelLifts.signage() lists both call station plates of every level lift as wall-plane rectangles', !bad.length, bad);
  }

  // ---------------------------------------------------------------- report
  budgetStop('report');
  if (!MUTATE || FULL) record('A0.errors', 'no runtime errors during the walks', H.errors.length <= W.errorsBefore, H.errors.slice(W.errorsBefore, W.errorsBefore + 5).map(String));
  const failed = results.filter((r) => !r.pass);
  // Note: a mutant is killed only by a failure inside its target groups; anything else is a wrong-reason or no kill (exit 3), never exit 1.
  const killedRight = !MUTATE || FULL || failed.some((r) => TARGET[MUTATE].some((g) => r.id === g || r.id.startsWith(g + '.')));
  if (JSON_OUT) {
    process.stdout.write(JSON.stringify({ pass: !failed.length, mutate: MUTATE || null, ms: Date.now() - T0, bootErrors: bootErr, results }, null, 1) + '\n');
  } else {
    if (MUTATE) console.log('MUTATE ' + MUTATE + ' (expect FAIL)');
    for (const b of bootErr) console.log('BOOT  ' + b);
    for (const r of results) {
      console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.id + '  ' + r.title);
      if (!r.pass) for (const d of r.detail.slice(0, 8)) console.log('        ' + d);
    }
    console.log('\n' + (failed.length ? 'FAILED ' + failed.length + ' of ' + results.length + ' assertions' : 'ALL ' + results.length + ' assertions passed') + ' in ' + ((Date.now() - T0) / 1000).toFixed(1) + ' s');
  }
  if (MUTATE) {
    if (killedRight && failed.length) mut.killed(MUTATE, failed[0].id + ' ' + failed[0].title);
    mut.survived(MUTATE, 'not killed in its target groups ' + TARGET[MUTATE].join(',') + ' (' + failed.length + ' other failure(s))');
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('level lift walk check crashed: ' + (e && e.stack || e)); if (MUTATE) mut.broken(MUTATE, e); process.exit(2); });
