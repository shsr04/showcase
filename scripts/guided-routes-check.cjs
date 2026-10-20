// Note: H2 route proof, no browser: real geometry + ops plant in one Node VM (lib/geometry.cjs), grid plan from the real colliders (lib/walkgrid.cjs), then the real 08-physics capsule walks every leg at 2.4 m/s in the settled post-impact world (t=2).
// Note: evidence class: Simulation verified + geometric.
// Note: It is NOT a browser route walk and NOT a fresh-player result; the worker-to-main snapshot latency of the app is not modelled.
// Usage: node scripts/guided-routes-check.cjs [leg-name ... | extra | persist | register | homecore | power | negative | speed | speed22 [interlock [variant:NAME]] | release [semantics] [mutants]] [mutant:ack-isolation | mutant:wrong-turn-seal | mutant:reach-literal | mutant:no-belt-drive (speed runs)]
// Note: a leg-name filter that matches no leg fails. rm16-M2/X1/F1 mutant contract (lib/mutate.cjs): a `mutant:<name>` word or a lowered GUIDED_MARGIN_FLOOR makes the run print `MUTANT-KILLED <name>` and exit 1 when a check fails, `MUTANT-SURVIVED` and exit 3 when none does, `MUTANT-ERROR` and exit 2 for an unknown name, a stale anchor or a crash.
// Note: release mode words: `release guards mutants` runs only the three enclosed-cell mutants (handler, powered, panel-guard) and passes (exit 0) when all are caught.
// Note: logs go to $ROUTES_LOG_DIR (default os.tmpdir()) as guided-routes-check[.<mode>].log, never into scripts/.
// Note: `speed` = 14 m/s assertions (about one boot per fps/lag pair, under 120 s); `speed22` = 22 m/s (sprint on a powered belt), asserted like `speed`, opt-in only because the runner keeps the two apart.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { boot } = require('./lib/walkgrid.cjs');
const mut = require('./lib/mutate.cjs');

const out = [];
const log = (...a) => { const s = a.join(' '); out.push(s); console.log(s); };
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)))); };

// Note: a leg = ordered stops; 'fine' stops use the 0.2 m grid, 'walk' stops follow the ring walkway at 1 m; stops are terminals (stand points), places or gate lanes.
// Note: C-004 PK-1b: LEGS are generated from the destinations register (scripts/lib/destinations.cjs CONNECTIONS); a new destination adds a leg by data. Lift and spoke connections (mode) run through runModeLeg below.
const DEST = require('./lib/destinations.cjs');
// Note: the Spoke lift legs need the Garden, vegetation and elevator modules in the headless world.
const WORLD_OPTS = { extra: ['40-veg.js', '50-garden.js', '60-elevators.js'] };
const LEGS = DEST.legs();
// Note: per-connection evidence records (anchors, door ids, walkway/lift edges, total travel time, slowest wait), written by --out FILE and validated by guided-route-evidence-check.cjs.
const EVIDENCE = [];

function resolveStop(W, spec) {
  const H = W.H, R = W.R;
  let kind = 'fine', s = spec;
  if (s.startsWith('walk:')) { kind = 'walk'; s = s.slice(5); }
  if (/^spoke:[A-F]$/.test(s)) return { kind, p: { s: W.H.C.SPOKE_THETA[s.charCodeAt(6) - 65] * R + 10, y: 0, rho: R }, label: 'Spoke ' + s[6] + ' tower approach' };
  if (s === 'here') return { kind, p: W.cur(), label: 'current position' };
  if (s === 'lane:portal-exit') { const sP = H.C.HOME_CORE.portal.theta * R; return { kind, p: { s: sP - 12, y: 0, rho: R }, label: 'Ring Deck exit lane' }; }
  if (s.startsWith('lane:')) { const q = resolveStop(W, s.slice(5)).p; return { kind, p: { s: q.s, y: 0, rho: R }, label: 'walkway lane at ' + s.slice(5) }; }
  if (s.startsWith('place:')) { const pl = H.places.get(s.slice(6)); const c = H.geo.toCyl(pl.pos); return { kind, p: { s: c.theta * R, y: c.y, rho: c.rho }, label: pl.label || s }; }
  const t = W.O.term.get(s);
  if (!t || !t.stand) throw new Error('no stand point for ' + s);
  const c = H.geo.toCyl(t.stand);
  return { kind, p: { s: c.theta * R, y: c.y, rho: c.rho }, label: s };
}

// Note: causal state of every door on the plan before anybody approaches (settled start): plant parts for gate leaves, geometry for building doors.
function preState(W, id) {
  const H = W.H, O = W.O;
  const m = /^structure-gate-(\d+)-(\d+)/.exec(id);
  if (m) {
    const gi = +m[1], di = +m[2], tag = H.C.GATE_TAGS[gi], g = O.world.gate(gi), part = 'bnd.gate_' + tag + '_door_' + di;
    const b = O.atmo.boundary(part), mem = O.atmo.boundary('bnd.gate_' + tag + '_membrane'), dc = H.phys.doors.find((d) => d.id === id);
    const ra = O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[gi] - 12 / H.C.R_FLOOR, 0, H.C.R_FLOOR - 1.5)), rb = O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[gi] + 12 / H.C.R_FLOOR, 0, H.C.R_FLOOR - 1.5));
    return { kind: 'pedestrian gate leaf', collider: id, leaf: part, membrane: 'bnd.gate_' + tag + '_membrane', gate: H.C.GATE_NAMES[gi], mode: g.doors[di].mode, requested: g.doors[di].requested, position: g.doors[di].position, powered: g.doors[di].powered, blocked: b.blocked, jammed: b.jammed, membraneOpenFraction: g.membrane, membranePowered: mem.powered, membraneBlocked: mem.blocked, sealed: g.sealed, dPkPa: +(ra.pressureKPa - rb.pressureKPa).toFixed(4), pressureQuality: ra.quality + '/' + rb.quality, colliderOpenAtStart: !!dc.isOpen() };
  }
  const d = H.ring.doors.find((x) => x.id === id);
  if (d) return { kind: d.plain ? 'building/room door (local presence, no plant part)' : 'ring door', collider: id, axis: d.axis, s: +d.s.toFixed(1), y: +d.y.toFixed(1), width: +d.w.toFixed(2), openAtStart: d.amt > 0.8 };
  return { kind: 'unknown', collider: id };
}

// Note: mutant words of this run (argv `mutant:<name>`); a mutant seals every gate through the ordinary dispatch path at the point its leg observes a changed world.
const MUTANT = (process.argv.slice(2).find((a) => a.startsWith('mutant:')) || '').slice(7) || null;
// Note: speed-run mutants (vm source patches, each must fail the speed22 run): the gate reach back to a literal, and the belt drive removed (22 m/s must really come from the floor drive).
// Note: names a `mutant:` word may take; patches live in SPEED_PATCH / IL_PATCH, the two homecore names in lib/lift-route.cjs, `margin-floor` is the lowered GUIDED_MARGIN_FLOOR.
const SPEED_PATCH = { 'reach-literal': [['20-structure.js', 'leadTime: gateLead(),', 'leadTime: 0,']], 'no-belt-drive': [['62-belt-drive.js', "H.phys.addFloorDrive('belts', api.drive);", '']] };
function sealAllGates(W) {
  const H = W.H, O = W.O, T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id;
  for (const tag of H.C.GATE_TAGS) O.dispatch.set('bnd.gate_' + tag, 'mode', 'closed', { terminal: T });
  for (let k = 0; k < 360; k++) for (let i = 0; i < 5; i++) W.frame(1 / 60, false);
}
// Note: ACK through the ordinary caution-and-warning path, then 10 s of plant time so the world is settled after the press.
function acknowledgeAll(W) {
  W.O.cw.acknowledge('all', null);
  for (let k = 0; k < 120; k++) for (let i = 0; i < 5; i++) W.frame(1 / 60, false);
}
// Note: evidence record of one connection from its parts (each part {anchors, doors, lengthM, sec, slowest}) and optional lift record.
function evidenceOf(c, parts, lift, status, reason) {
  const doors = []; for (const p of parts) for (const d of p.doors || []) if (!doors.includes(d)) doors.push(d);
  const lengthM = +parts.reduce((a, p) => a + (p.lengthM || 0), 0).toFixed(1), sec = +(parts.reduce((a, p) => a + (p.sec || 0), 0) + (lift ? lift.total - (lift.walkSec || 0) : 0)).toFixed(1);
  const edges = parts.map((p) => ({ kind: p.kind || 'walkway', m: +(p.lengthM || 0).toFixed(1), sec: p.sec })).concat(lift ? [{ kind: 'lift', ringKey: lift.ringKey, dir: lift.dir, waitSec: lift.wait, rideSec: lift.rideDoors }] : []);
  const slowest = Math.max(0, ...parts.map((p) => p.slowest || 0), lift ? lift.wait || 0 : 0);
  return { id: c.id, name: c.name, from: c.from, to: c.to, status, reason: reason || null, anchors: parts.flatMap((p) => p.anchors || []).filter((x, i, a) => a.indexOf(x) === i), doors, edges, lengthM, totalSec: sec, slowestWaitSec: +slowest.toFixed(2), lift: lift ? { ringKey: lift.ringKey, dir: lift.dir, waitSec: lift.wait, rideSec: lift.rideDoors } : null, teleports: 0, clock: 'capsule 2.4 m/s, game frames 1/60 s' };
}
async function runLeg(def) {
  const W = await boot();
  if (def.ack) { acknowledgeAll(W); if (MUTANT === 'ack-isolation') sealAllGates(W); }
  const parts = [], c = DEST.CONNECTIONS.find((x) => x.id === def.id) || { id: def.id, name: def.name };
  if (!def.parts) parts.push(await runPart(def, W, def.stops, def.name));
  else for (let i = 0; i < def.parts.length; i++) {
    if (i > 0 && MUTANT === 'wrong-turn-seal') sealAllGates(W);
    parts.push(await runPart(def, W, def.parts[i], def.name + (i === 0 ? ' (out)' : ' (back)')));
  }
  EVIDENCE.push(evidenceOf(c, parts.filter((p) => p && !p.failed), null, parts.every((p) => p && !p.failed) ? 'walked' : 'failed'));
}
// Note: lift connections (Home Core lift to Haven A and back): the walk to the lift, the real level-lift ride through scripts/lib/lift-route.cjs rideLevelLift, the walk out; spoke connections (Garden) are recorded as open until a cab-ride model exists.
async function runModeLeg(c) {
  log('\n=== LEG: ' + c.name + ' ===');
  if (c.mode === 'spoke-lift') return runSpokeLeg(c);
  const LR = require('./lib/lift-route.cjs');
  const W = await boot(), plan = (Wx, a, b, tol) => Wx.plan(a, b, { cell: 0.2, goalRho: b.rho, tol: tol || 0.6, maxExpand: 1.5e6 });
  const parts = [], dest = DEST.standId(c.to), src = DEST.standId(c.from);
  let lift = null;
  if (c.mode === 'lift-down') {
    parts.push(await runPart(c, W, [src, 'lane:' + src, 'walk:lane:' + dest], c.name + ' (ring)'));
    lift = await LR.rideLevelLift({ check, log }, W, { ringKey: c.lift, dir: 'down', exitTo: resolveStop(W, dest).p, plan });
    if (lift.doors) parts.push({ anchors: [dest], doors: lift.doors, lengthM: 0, sec: lift.walkToCall + lift.board + (lift.exit || 0), kind: 'fine', slowest: 0 });
  } else {
    W.place(resolveStop(W, src).p, 0);
    lift = await LR.rideLevelLift({ check, log }, W, { ringKey: c.lift, dir: 'up', exitTo: resolveStop(W, 'lane:' + src).p, plan });
    if (lift.doors) parts.push({ anchors: [src], doors: lift.doors, lengthM: 0, sec: lift.walkToCall + lift.board + (lift.exit || 0), kind: 'fine', slowest: 0 });
    if (lift.ok) parts.push(await runPart(c, W, ['here', 'walk:lane:' + dest, dest], c.name + ' (ring)'));
  }
  if (lift) { lift.ringKey = c.lift; lift.dir = c.mode === 'lift-down' ? 'down' : 'up'; lift.walkSec = (lift.walkToCall || 0) + (lift.board || 0) + (lift.exit || 0); }
  check(c.name + ': no engine errors', W.H.errors.length === W.errorsBefore, W.H.errors.slice(0, 3));
  EVIDENCE.push(evidenceOf(c, parts.filter((p) => p && !p.failed), lift && lift.ok ? lift : null, lift && lift.ok && parts.every((p) => p && !p.failed) ? 'walked' : 'failed'));
}
// Note: Spoke lift connections (Garden and return): ring walk to the tower, real call/board/ride/exit through scripts/lib/spoke-route.cjs, Garden walk to the register anchor; the return starts at the anchor, calls the car at the kiosk and rides down to the Ring Deck lane.
async function runSpokeLeg(c) {
  const SR = require('./lib/spoke-route.cjs');
  const W = await boot(WORLD_OPTS), plan = (Wx, a, b, tol) => Wx.plan(a, b, { cell: 0.2, goalRho: b.rho, tol: tol || 0.6, maxExpand: 1.5e6 });
  SR.enableElevators(W);
  const R = W.R, parts = [], gd = DEST.byKey('garden'), anchorP = resolveStop(W, gd.anchor).p, spoke = c.spoke;
  const ringKey = c.back ? DEST.standId(c.to) : DEST.standId(c.from);
  let lift = null;
  if (!c.back) {
    parts.push(await runPart(c, W, [ringKey, 'lane:' + ringKey, 'walk:lane:spoke:' + spoke, 'spoke:' + spoke], c.name + ' (ring)'));
    if (parts[0].failed) { EVIDENCE.push(evidenceOf(c, [], null, 'failed', 'ring walk to the tower failed')); return; }
    lift = await SR.rideSpokeLift({ check, log }, W, { spoke, dir: 'up', plan, garden: anchorP });
  } else {
    W.place(anchorP, 0);
    const k = W.H.C.GARDEN_RHO0, kp = { s: 6 * R / k, y: 0, rho: k };
    const wk = SR.walkLocal(W, kp, { maxSec: 60 });
    check(c.name + ': walked from the Garden anchor to the kiosk call station with the real capsule', wk.ok, wk);
    lift = await SR.rideSpokeLift({ check, log }, W, { spoke, dir: 'down', plan, exitTo: resolveStop(W, 'lane:spoke:' + spoke).p });
    if (lift.ok) { lift.total += wk.sec || 0; parts.push(await runPart(c, W, ['here', 'walk:lane:' + DEST.standId(c.to), DEST.standId(c.to)], c.name + ' (ring)')); }
  }
  check(c.name + ': no engine errors', W.H.errors.length === W.errorsBefore, W.H.errors.slice(0, 3));
  const ok = lift && lift.ok && parts.every((p) => p && !p.failed);
  const rec = ok ? evidenceOf(c, parts.filter((p) => p && !p.failed), { ringKey: 'spoke' + spoke, dir: c.back ? 'down' : 'up', wait: lift.wait, rideDoors: lift.ride, total: lift.total, walkSec: lift.board + lift.exit }, 'walked') : evidenceOf(c, [], null, 'failed', 'spoke ride not completed');
  if (ok) { rec.anchors = (c.back ? [gd.anchor, DEST.standId(c.to)] : [DEST.standId(c.from), gd.anchor]); rec.doors = rec.doors.concat(lift.doors || []).filter((x, i, a) => a.indexOf(x) === i); rec.teleports = lift.teleports; rec.edges = rec.edges.map((e) => (e.kind === 'lift' ? Object.assign(e, { kind: 'spoke-lift' }) : e)); rec.lift.rideSec = lift.ride; }
  EVIDENCE.push(rec);
}
async function runPart(def, W, stopsSpec, name) {
  log('\n=== LEG: ' + name + ' ===');
  const stops = stopsSpec.map((s) => resolveStop(W, s));
  const rec = { anchors: stops.map((x) => x.label), doors: [], lengthM: 0, sec: 0, slowest: 0 };
  let pts = [], doors = [], len = 0, planned = true;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1], coarse = b.kind === 'walk';
    const r = W.plan(a.p, b.p, { cell: coarse ? 1 : 0.2, yBand: coarse ? [-12, 12] : undefined, goalRho: b.p.rho, tol: coarse ? 1 : 0.6, maxExpand: 1.5e6 });
    if (!r.ok) { check(name + ': grid path ' + a.label + ' -> ' + b.label, false, { reason: r.reason, nearest: r.nearest }); planned = false; break; }
    pts = pts.concat(r.points); for (const d of r.doors) if (!doors.includes(d)) doors.push(d); len += r.length;
  }
  if (!planned) return { failed: true };
  check(name + ': grid/graph path exists over all doorways and thresholds (0.2 m cells, capsule r 0.35 + 0.07)', true, { points: pts.length, lengthM: +len.toFixed(0), doors: doors.length });
  log('Doors/boundaries on the path with settled-start state:');
  for (const id of doors) log('  ' + JSON.stringify(preState(W, id)));
  // Note: the same doors must be real obstacles when closed (no blanket bypass).
  for (const id of doors) {
    const dc = W.H.phys.doors.find((d) => d.id === id);
    if (!dc) continue;
    const ok = dc.isOpen() || !!W.blockedByColliders(dc.s, dc.y, dc.rho0 === undefined ? W.R : dc.rho0, true);
    check('  collider ' + id + ' blocks the capsule while closed', ok);
  }
  W.place(stops[0].p, 0);
  const t = Date.now();
  const w = W.walk(pts, { maxSec: 6000 });
  log('walk: ok=' + w.ok + ' gameSec=' + w.gameSec + ' (' + (len / Math.max(w.gameSec, 1)).toFixed(2) + ' m/s avg) wallMs=' + (Date.now() - t) + ' stalls=' + w.stalls.length + ' falls=' + w.falls + ' end=' + JSON.stringify(w.end));
  let slowest = 0;
  for (const [id, r] of w.doors) {
    if (!doors.includes(id)) continue;
    const waitF = r.closedNearFrames || 0;
    slowest = Math.max(slowest, waitF);
    log('  door ' + id + ': nearAt=' + (r.tNear === undefined ? '-' : (r.tNear / 60).toFixed(1)) + 's openAt=' + (r.tOpen === undefined ? '-' : (r.tOpen / 60).toFixed(1)) + 's passAt=' + (r.tPass === undefined ? '-' : (r.tPass / 60).toFixed(1)) + 's closedWhileWithin1.2m=' + (waitF / 60).toFixed(2) + 's openAtPass=' + r.openAtPass + (r.state ? ' state=' + JSON.stringify(r.state) : ''));
  }
  log('slowest door wait (capsule within 1.2 m of a closed door): ' + (slowest / 60).toFixed(2) + ' s');
  if (w.stalls.length) log('STALLS ' + JSON.stringify(w.stalls));
  Object.assign(rec, { doors: doors.slice(), lengthM: len, sec: w.gameSec, slowest: slowest / 60 });
  check(name + ': walked through every door with the real capsule, no stall, no fall', w.ok, { gameSec: w.gameSec, stalls: w.stalls.length, falls: w.falls });
  check(name + ': no door left the capsule waiting more than 3 s', slowest / 60 <= 3, (slowest / 60).toFixed(2) + ' s');
  check(name + ': no engine errors', W.H.errors.length === W.errorsBefore, W.H.errors.slice(0, 3));
  return rec;
}


// Note: I4/A05 negative check: the same gate under a REAL unsafe condition must still stop the real capsule and show its cause at the boundary.
// Note: Cases: 'safe' control, 'closed' = the gate commanded closed through the ordinary dispatch path (sector isolation: membrane deployed, leaves held), 'pressure' = a real hull breach in the compartment before the gate (pressure difference above dp_limit).
async function runNegative(gi) {
  for (const mode of ['safe', 'closed', 'pressure']) {
    const W = await boot();
    const H = W.H, O = W.O, R = W.R, th = H.C.GATE_THETA[gi], sG = th * R, tag = H.C.GATE_TAGS[gi], name = H.C.GATE_NAMES[gi];
    const rd = (d) => O.atmo.reading(H.geo.cyl(th + d / R, 0, R - 1.5));
    const dPnow = () => +(rd(-12).pressureKPa - rd(12).pressureKPa).toFixed(2);
    let note = '';
    // Note: boundary control needs the 'boundaries' capability (life-support console); both cases use the ordinary dispatch path, not a state patch.
    const T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id, run = (sec, until) => { for (let k = 0; k < sec * 12 && !(until && until()); k++) for (let i = 0; i < 5; i++) W.frame(1 / 60, false); };
    if (mode === 'closed') {
      const r = O.dispatch.set('bnd.gate_' + tag, 'mode', 'closed', { terminal: T });
      note = 'dispatch ok=' + (r && r.ok) + (r && r.diag ? ' ' + r.diag.code : '');
      run(120);
    } else if (mode === 'pressure') {
      const r = O.dispatch.set('bnd.gate_' + tag + '_membrane', 'mode', 'closed', { terminal: T });
      run(120);
      const cid = O.atmo.compartmentAt(H.geo.cyl(th - 12 / R, 0, R - 1.5));
      note = 'membrane dispatch ok=' + (r && r.ok) + ', breach ' + cid + ' 40 m2 ok=' + O.atmo.breach(cid, 40);
      run(900, () => Math.abs(dPnow()) > 2.5);
    }
    const dp = dPnow();
    const pts = []; for (let d = -20; d <= 20; d += 0.5) pts.push({ s: sG + d, y: 0, rho: R });
    W.place(pts[0], 0);
    const w = W.walk(pts, { maxSec: 70 });
    const st = W.doorState('structure-gate-' + gi + '-1'), b = O.atmo.boundary('bnd.gate_' + tag + '_door_1');
    const ds = W.wrap(W.cur().s - sG), crossed = ds > 1.5;
    log('\n=== NEGATIVE ' + name + ' mode=' + mode + ' dP=' + dp + ' kPa ' + note + ' ===');
    log('  capsule end ds=' + ds.toFixed(1) + ' m, crossed=' + crossed + ', stalls=' + w.stalls.length + ', leaf state=' + JSON.stringify(st));
    log('  boundary: ' + JSON.stringify(Object.assign({}, b, { pres: undefined })).slice(0, 400));
    // Note: F3 local indication: the gate panel rows must name the real cause and show both pressure samples.
    const rows = W.H.structure.gatePanelRows(gi, th), rowOf = (k) => (rows.find((r) => r[0] === k) || [])[1];
    log('  gate panel rows: ' + JSON.stringify(rows));
    if (mode === 'safe') check(name + ' safe panel: LEAVES not held, PRESSURE shows both samples', !/INTERLOCK|MODE|POWER|JAMMED|LEAK/.test(rowOf('LEAVES') || '') && /A .* B /.test(rowOf('PRESSURE') || ''), rows);
    if (mode === 'closed') check(name + ' closed panel: LEAVES says held by mode', /HELD · MODE CLOSED/.test(rowOf('LEAVES')), rowOf('LEAVES'));
    if (mode === 'pressure') check(name + ' pressure panel: LEAVES says PRESSURE INTERLOCK and PRESSURE shows both samples', rowOf('LEAVES') === 'PRESSURE INTERLOCK' && /A .* B /.test(rowOf('PRESSURE')), rows);
    if (mode === 'safe') check(name + ' safe control: capsule crosses', crossed && w.ok, { ds, stalls: w.stalls.length });
    else {
      check(name + ' ' + mode + ': capsule did NOT cross the gate (collision preserved)', !crossed, { ds });
      check(name + ' ' + mode + ': leaf closed while the capsule stood at it', st && st.position < 0.05, st && st.position);
      if (mode === 'pressure') { check(name + ' pressure: dP above the 2 kPa interlock limit', Math.abs(dp) > 2, dp); check(name + ' pressure: boundary reports why it stays closed (leak-response hold autoClosed or software interlock held)', !!(b.interlockHeld || b.autoClosed), { interlockHeld: b.interlockHeld, autoClosed: b.autoClosed, presence: st && st.presence }); }
      else check(name + ' closed: gate reports mode closed' , st && st.mode === 'closed', st && st.mode);
    }
  }
}

// Note: F3 valid power loss (RED/GREEN): the leaf's supplying breaker is opened through the ordinary breaker call; the healthy-looking leaf must stay shut, name the missing actuator power and the breaker with its control location, stop the capsule, and the remedy (closing that breaker from the power terminal) must reopen the gate.
// Note: Reachability of the control with the whole gate row solid is planned from both sides.
async function runPower(gi) {
  for (const phase of ['control', 'loss', 'restored']) {
    const W = await boot();
    const H = W.H, O = W.O, R = W.R, th = H.C.GATE_THETA[gi], sG = th * R, tag = H.C.GATE_TAGS[gi], name = H.C.GATE_NAMES[gi], part = 'bnd.gate_' + tag + '_door_1';
    const T = 'term.power.prog', run = (sec) => { for (let k = 0; k < sec * 12; k++) for (let i = 0; i < 5; i++) W.frame(1 / 60, false); };
    const cid = O.power.circuitOf(part), cb = O.power.circuit(cid).feeder;
    let rOpen = null;
    if (phase !== 'control') { rOpen = O.dispatch.call(cb, 'open', {}, { terminal: T }); run(30); }
    if (phase === 'restored') { const rc = O.dispatch.call(cb, 'close', {}, { terminal: T }); run(30); check(name + ' restored: close accepted from ' + T, !!(rc && rc.ok), rc && rc.error); }
    const b0 = O.atmo.boundary(part), rows = H.structure.gatePanelRows(gi, th), rowOf = (k) => (rows.find((r) => r[0] === k) || [])[1];
    log('\n=== POWER ' + name + ' phase=' + phase + ' breaker=' + cb + ' ===');
    log('  boundary: ' + JSON.stringify(b0)); log('  panel rows: ' + JSON.stringify(rows));
    const pts = []; for (let d = -20; d <= 20; d += 0.5) pts.push({ s: sG + d, y: 0, rho: R });
    W.place(pts[0], 0);
    const w = W.walk(pts, { maxSec: 70 });
    const st = W.doorState('structure-gate-' + gi + '-1'), ds = W.wrap(W.cur().s - sG), crossed = ds > 1.5;
    log('  capsule end ds=' + ds.toFixed(1) + ' crossed=' + crossed + ' leaf=' + JSON.stringify(st));
    if (phase === 'control') {
      check(name + ' control: breaker closed, leaf powered, no SUPPLY row, capsule crosses', b0.powered === true && !b0.supply && !rows.some((r) => r[0] === 'SUPPLY') && crossed && w.ok, { powered: b0.powered, crossed });
    } else if (phase === 'loss') {
      check(name + ' loss: breaker open accepted (ordinary dispatch)', !!(rOpen && rOpen.ok), rOpen && rOpen.error);
      check(name + ' loss: leaf reports no actuator power (powered false, mode still auto)', b0.powered === false && b0.mode === 'auto', { powered: b0.powered, mode: b0.mode });
      check(name + ' loss: boundary supply names the feeder breaker ' + cb + ' (open) and where its control is', !!b0.supply && b0.supply.breaker === cb && b0.supply.breakerState === 'open' && !!b0.supply.control && /SWITCHGEAR/.test(b0.supply.control.room), b0.supply);
      check(name + ' loss: panel LEAVES says NO ACT. POWER, SUPPLY names the breaker, CB AT names the room', rowOf('LEAVES') === 'NO ACT. POWER' && /^CB S\d\/[A-Z]+/.test(rowOf('SUPPLY') || '') && /SWITCHGEAR/.test(rowOf('CB AT') || ''), rows);
      check(name + ' loss: capsule did NOT cross (collision preserved), leaf stayed closed', !crossed && st.position < 0.05, { ds, pos: st.position });
    } else {
      check(name + ' restored: leaf powered again, no supply fault shown', b0.powered === true && !rows.some((r) => r[0] === 'SUPPLY') && rowOf('LEAVES') !== 'NO ACT. POWER', { powered: b0.powered });
      check(name + ' restored: capsule crosses after the breaker is closed', crossed && w.ok, { ds, stalls: w.stalls.length });
    }
    if (phase === 'loss') {
      // Note: remedy reachability: every leaf of the sector's bus is solid, the Ring Deck must still connect each gate side to the power terminal stand point.
      const gates = []; for (let k = 0; k < H.C.GATE_TAGS.length; k++) if (O.power.circuitOf('bnd.gate_' + H.C.GATE_TAGS[k] + '_door_1') === cid) gates.push(k);
      W.solidGates = gates;
      const t = O.term.get(T), c = H.geo.toCyl(t.stand), goal = { s: c.theta * R, y: c.y, rho: c.rho };
      for (const side of [-1, 1]) {
        const from = { s: sG + side * 12, y: 0, rho: R }, t0 = Date.now();
        const r = W.plan(from, { s: goal.s, y: 0, rho: R }, { cell: 1, yBand: [-12, 12], goalRho: R, tol: 1, maxExpand: 1.5e6 });
        log('  reach ' + T + ' from gate ' + name + ' side ' + (side < 0 ? 'A' : 'B') + ' with gates ' + gates.map((k) => H.C.GATE_NAMES[k]).join(',') + ' solid: ' + (r.ok ? 'path ' + r.length.toFixed(0) + ' m' : r.reason + ' nearest ' + JSON.stringify(r.nearest)) + ' (' + (Date.now() - t0) + ' ms)');
        // Note: the enclosed ring cell (side B for A1) has no breaker control reachable on foot; E-018 is closed by C-032: the battery-backed local release (mode 'release') is the way out, so this line is informational and not a pass.
        if (r.ok) check(name + ' loss: power terminal reachable from side ' + (side < 0 ? 'A' : 'B') + ' without crossing the unpowered gates', true, r.length.toFixed(0) + ' m');
        else log('INFO (E-018 closed by C-032, covered by mode release) ' + name + ' loss: power terminal NOT reachable from side ' + (side < 0 ? 'A' : 'B') + ' (' + r.reason + '): the occupied ring cell is enclosed by unpowered gates; the way out is the emergency release of the gate station, asserted in mode release');
      }
      W.solidGates = null;
    }
    check(name + ' ' + phase + ': no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3));
  }
}

// Note: RR-7 regression guard, not a spec limit: the smallest open margin (m of free path between the leaf reaching the open threshold and the capsule) of the 14 m/s sweep must stay >= 1.5 m.
// Note: Measured 1.7 m under the assumed 100 ms bridge latency (1.4 m of it is that latency); GUIDED_MARGIN_FLOOR may raise the floor, a value below 1.5 fails the speed run (rm-C8).
const MARGIN_FLOOR_MIN = 1.5;
const MARGIN_FLOOR = Number(process.env.GUIDED_MARGIN_FLOOR || MARGIN_FLOOR_MIN);
const floorLowered = (f) => !(f >= MARGIN_FLOOR_MIN);
// Note: a lowered GUIDED_MARGIN_FLOOR is the mutant `margin-floor` (killed when the speed run fails).
const MARGIN_MUTANT = process.env.GUIDED_MARGIN_FLOOR !== undefined && floorLowered(MARGIN_FLOOR);
// Note: a missing margin counts as a failure, so a case that never measured one cannot hide.
const marginFloorFails = (rows, floor) => rows.filter((r) => typeof r.openMarginM !== 'number' || !(r.openMarginM >= floor));
(function marginSelfTest() {
  const good = [{ openMarginM: 1.7 }, { openMarginM: 1.5 }], one = [{ openMarginM: 1.7 }, { openMarginM: 1.4 }], none = [{ openMarginM: 1.7 }, { openMarginM: null }], neg = [{ openMarginM: -0.2 }];
  // Note: F-routes-4 an unrounded 1.46 m must fail the 1.5 m floor (a one-decimal rounding would pass it); a lowered floor is flagged.
  if (marginFloorFails([{ openMarginM: 1.46 }], 1.5).length !== 1 || !floorLowered(1.2) || !floorLowered(NaN) || floorLowered(1.5) || floorLowered(2)) throw new Error('margin floor self-test failed (rounding or lowered floor)');
  if (marginFloorFails(good, 1.5).length !== 0 || marginFloorFails(one, 1.5).length !== 1 || marginFloorFails(none, 1.5).length !== 1 || marginFloorFails(neg, 1.5).length !== 1) throw new Error('margin floor self-test failed');
})();
// Note: sprint-speed gate crossing (spec F3/H1, G15.4/A49): healthy auto gate A1, sprinting capsule on both halves of the main leaf, both directions, every plant tick phase, 30 and 60 fps, emulated worker bridge lag.
// Note: 14 m/s is the plain sprint; 22 m/s is the sprint on a powered belt (14 own + 8 belt through the real floor-drive channel and the H.beltDrive mirror, each half on its own direction); both are asserted: zero door-blocked collisions, no slowdown below 75 percent, open margin >= the floor.
async function runSpeed(speed) {
  const fails = [], rows = [];
  const belt = speed > 14 ? speed - 14 : 0;
  // Note: lane y and travel direction; the belt halves carry y < 0 toward +s and y > 0 toward -s (C.LANE), so a belted walker rides the half that goes his way; plain sprints use both halves both ways.
  const lanes = belt ? [[-1.5, 1], [1.5, -1]] : [[-1.5, 1], [1.5, 1], [-1.5, -1], [1.5, -1]];
  // Note: one boot per fps/lag pair; between crossings the plant runs until every leaf of the gate is shut again, so each case starts from the settled closed gate.
  for (const dt of [1 / 60, 1 / 30]) for (const lag of [0, 0.1]) {
   const W = await boot(SPEED_PATCH[MUTANT] ? { patch: SPEED_PATCH[MUTANT] } : {});
   // Note: the capsule rests 3 m behind the leaf after a crossing; move it away, then run real frames until the plant leaf AND the collider are shut (a plant-only advance leaves the collider open).
   const leaf = W.H.phys.doors.find((d) => d.id === 'structure-gate-0-1');
   const settle = () => { W.place({ s: W.H.C.GATE_THETA[0] * W.R - 90, y: 0, rho: W.R }, 0); for (let k = 0; k < 3600 && (k < 600 || !W.O.world.gate(0).doors.every((d) => d.position < 0.01) || leaf.leaf() > 0.01); k++) W.frame(1 / 60, false); }; // Note: at least 10 s of rest so hold-open timers and tick phase match a fresh boot.
   for (const [y, dir] of lanes) for (const phase of [0, 0.0625, 0.125, 0.1875]) {
    settle();
    const r = W.sprintCross({ gi: 0, y, dir, belt, speed, dt, phase, lag, approach: belt ? 120 : 90 });
    const row = { speed, fps: Math.round(1 / dt), lagMs: lag * 1000, lane: y, dir, tickPhase: phase, passed: r.passed, collisions: r.collisions, minSpeed: +r.minSpeed.toFixed(1), speedAtGate: r.speedAtGate === undefined ? null : +r.speedAtGate.toFixed(1), openMarginM: r.openMargin === undefined ? null : r.openMargin, end: r.end };
    rows.push(row); log('  ' + JSON.stringify(row));
    if (!r.passed || r.collisions > 0 || r.minSpeed < 0.75 * speed) fails.push(row);
   }
  }
  const n = rows.length, worst = rows.reduce((a, r) => (r.openMarginM !== null && r.openMarginM < a ? r.openMarginM : a), Infinity);
  log('speed ' + speed + ' m/s: ' + (n - fails.length) + '/' + n + ' crossings passed without a collision or slowing below 75 percent of speed; smallest open margin ' + worst.toFixed(2) + ' m');
  check('A1 sprint ' + speed + ' m/s: margin floor is not lowered below ' + MARGIN_FLOOR_MIN + ' m (GUIDED_MARGIN_FLOOR=' + (process.env.GUIDED_MARGIN_FLOOR || 'unset') + ')', !floorLowered(MARGIN_FLOOR), MARGIN_FLOOR);
  check('A1 sprint ' + speed + ' m/s: every case keeps an open margin >= ' + MARGIN_FLOOR + ' m (smallest ' + worst.toFixed(2) + ' m)', marginFloorFails(rows, MARGIN_FLOOR).length === 0, marginFloorFails(rows, MARGIN_FLOOR).slice(0, 4));
  check('A1 sprint ' + speed + ' m/s: healthy gate passes in all ' + n + ' cases (30/60 fps x lag 0/100 ms x ' + lanes.length + ' lane/direction pairs x 4 tick phases), zero collisions', fails.length === 0, fails.slice(0, 4));
}

// Note: A49 / RC16-g8-2: "repeat with pressure, membrane, jam and no power" at 22 m/s. Real plant state per variant (no fake gate): breaker open and membrane deployed go through ordinary dispatch, jam and the pressure difference are FIXTURE patches of plant state (no ordinary path in this harness, as in lib/release-check.cjs).
// Note: each variant must stop the belt rider at the leaf face with a door-blocked cue and the matching cause line, and the real upstream belt units must read blocked; the healthy control must pass through the same harness.
const IL_PATCH = {
  // Note: variant ignored (weak implementation): the plant leaf moves although unpowered, although jammed, the collider ignores the deployed membrane, the pressure force limit is gone, no cue is raised, the belt units never halt.
  'il-no-power': [['83-ops-plant.js', 'function bndPowered(b) { const d = REG.get(b.id); return d && d.load ? d.load.powered() : true; }', 'function bndPowered(b) { return true; }']],
  'il-follows-request': [['20-structure.js', 'd.amt = m.position; d.requested = m.requested;', 'd.amt = Math.max(m.position, m.requested); d.requested = m.requested;']],
  'il-jam': [['83-ops-plant.js', 'if ((!powered && !batt) || s.jam || s.cond <= 0.05) { s.stall = true; continue; }', 'if ((!powered && !batt) || s.cond <= 0.05) { s.stall = true; continue; }']],
  'il-membrane': [['20-structure.js', 'gateMem[gi].mem > 0.5 ? 0 : st.amt', 'gateMem[gi].mem > 5 ? 0 : st.amt']],
  // Note: the pressure refusal has three layers (leak response holding the leaves and deploying the membrane, leaf program ΔP interlock, drive force limit); the mutant drops all three.
  'il-pressure': [['83-ops-plant.js', 'const dp = Math.abs(dpAcross(b)) * 1000;', 'const dp = 0;'], ['83-ops-plant.js', "'  #      IF rate < leak_rate',", "'  #      IF FALSE AND rate < leak_rate',"], ['83-ops-plant.js', "'  #        IF d.dp_abs > d.dp_limit',", "'  #        IF FALSE AND d.dp_abs > d.dp_limit',"]],
  'il-leak-cause': [['20-structure.js', "[(m, b) => !!(b && b.autoClosed), 'pressure hold by the leak response'],", "[(m, b) => false, 'x'],"]],
  'il-belt-leak-no-halt': [['89a-ops-belts.js', 'b.interlockHeld || b.autoClosed ||', 'b.interlockHeld ||']],
  'il-no-cue': [['08-physics.js', "H.events.emit('door-blocked'", "H.events.emit('door-blocked-off'"]],
  'il-belt-no-halt': [['89a-ops-belts.js', 'm.blocked = !!(b && (b.blocked ||', 'm.blocked = !!(false && (b.blocked ||']],
};
// Note: rm16-F1 every name a `mutant:` word may take; anything else exits 2 before a world boots.
const MUTANT_NAMES = ['ack-isolation', 'wrong-turn-seal', ...Object.keys(SPEED_PATCH), ...Object.keys(IL_PATCH), 'instant-car', 'landing-door', 'noclose'];
if (MUTANT && !MUTANT_NAMES.includes(MUTANT)) mut.unknown(MUTANT, MUTANT_NAMES);
const MUTANT_RUN = MUTANT || (MARGIN_MUTANT ? 'margin-floor' : null);
const IL_VARIANTS = [
  { id: 'healthy control', pass: true },
  { id: 'no power', cause: /no power/, setup: (W, ctx) => { W.O.dispatch.call(ctx.cb, 'open', {}, { terminal: 'term.power.prog' }); ctx.adv(30); } },
  { id: 'membrane', cause: /membrane deployed/, setup: (W, ctx) => { W.O.dispatch.set('bnd.gate_' + W.H.C.GATE_TAGS[0] + '_membrane', 'mode', 'closed', { terminal: ctx.T }); ctx.adv(150); } },
  { id: 'jam', cause: /leaf jammed/, setup: (W, ctx) => { W.O.plant.S.bnd[ctx.leafId].jam = true; ctx.adv(10); } },
  // Note: the leak response first holds the leaves (cause 'pressure hold ...') and later deploys the membrane on its own, so either cause is a correct, named refusal for this variant.
  // Warning: FIXTURE: the pressure difference is a scaled compartment inventory on the approach side (the stowed-membrane arch equalises within seconds), re-applied before every frame and plant tick; both sides are held so the leak response does not start.
  { id: 'pressure', cause: /pressure|membrane deployed/, hold: 0.85, setup: (W, ctx) => { ctx.adv(10); } },
];
async function runInterlock22() {
  const speed = 22, belt = speed - 14, lanes = [[-1.5, 1], [1.5, -1]], fails = [];
  const patch = IL_PATCH[MUTANT] ? { patch: IL_PATCH[MUTANT] } : {};
  // Note: `variant:<healthy|power|membrane|jam|pressure>` words select variants (default all); a mutant run names only the variant it must break.
  const only = process.argv.slice(2).filter((a) => a.startsWith('variant:')).map((a) => a.slice(8)), key = (v) => v.id.split(' ')[0] === 'no' ? 'power' : v.id.split(' ')[0];
  check('variant filter selects at least one variant (' + (only.join(',') || 'all') + ')', IL_VARIANTS.some((v) => !only.length || only.includes(key(v))), IL_VARIANTS.map(key));
  for (const v of IL_VARIANTS.filter((x) => !only.length || only.includes(key(x)))) {
    const W = await boot(patch), H = W.H, O = W.O, S = O.plant.S, R = W.R;
    const leafId = 'bnd.gate_' + H.C.GATE_TAGS[0] + '_door_1', door = H.phys.doors.find((d) => d.id === 'structure-gate-0-1'), sd = H.structure.gateDoors.find((x) => x.id === door.id);
    const T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id, cb = O.power.circuit(O.power.circuitOf(leafId)).feeder;
    const cidA = O.atmo.compartmentAt(H.geo.cyl(H.C.GATE_THETA[0] - 12 / R, 0, R - 1.5)), n0 = S.comp[cidA].n.slice();
    const cidB = O.atmo.compartmentAt(H.geo.cyl(H.C.GATE_THETA[0] + 12 / R, 0, R - 1.5)), nB = S.comp[cidB].n.slice();
    // Note: both sides are held (A scaled, B at its start inventory) so no pressure fall is sampled and the leak response stays out of the picture.
    const scale = (k) => { S.comp[cidA].n = n0.map((x) => x * k); S.comp[cidB].n = nB.slice(); };
    // Note: a held fixture is re-applied before every plant tick (advance in 0.25 s steps) and every frame.
    const ctx = { T, cb, leafId, scale, adv: (sec) => { if (!v.hold) return O.advance(sec, Math.ceil(sec / O.clock.DT) + 2); for (let t = 0; t < sec; t += 0.25) { scale(v.hold); O.advance(0.25, 2); } } };
    if (v.hold) { const f0 = W.frame.bind(W); W.frame = (dt, fwd) => { scale(v.hold); return f0(dt, fwd); }; }
    log('\n=== A49 INTERLOCK 22 m/s: ' + v.id + (MUTANT ? ' (MUTANT ' + MUTANT + ')' : '') + ' ===');
    if (v.setup) v.setup(W, ctx);
    const dp = Math.abs(O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[0] - 12 / R, 0, R - 1.5)).pressureKPa - O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[0] + 12 / R, 0, R - 1.5)).pressureKPa);
    const b0 = O.atmo.boundary(leafId), mem0 = O.atmo.boundary(leafId.replace('_door_1', '_membrane'));
    // Note: the fixture really holds the state it claims, read through the ordinary boundary views (a variant that silently did not apply would pass as healthy and be caught here).
    const held = v.pass ? b0.powered !== false && !b0.jammed && mem0.position > 0.98 && dp < 0.5 : v.id === 'no power' ? b0.powered === false : v.id === 'membrane' ? mem0.position < 0.02 : v.id === 'jam' ? b0.jammed === true : dp > 2;
    check('A49 ' + v.id + ': fixture state is real (powered ' + b0.powered + ', jammed ' + b0.jammed + ', membrane position ' + mem0.position + ', dP ' + dp.toFixed(2) + ' kPa)', held, { powered: b0.powered, jammed: b0.jammed, membrane: mem0.position, dp });
    // Note: the real belt units upstream of the gate (the two rows that run toward it) halt, or run for the healthy control.
    const units = H.opsBelts.rows.filter((r) => r.gateDown === leafId).map((r) => H.opsBelts.get(r.id));
    ctx.adv(10);
    check('A49 ' + v.id + ': the ' + units.length + ' real belt units running toward the gate ' + (v.pass ? 'are not halted' : 'read blocked (halt before the closed gate)'), units.length >= 2 && units.every((u) => !!u.m.blocked === !v.pass), units.map((u) => [u.id, u.m.blocked]));
    const rows = [];
    for (const dt of [1 / 60, 1 / 30]) for (const lag of [0, 0.1]) for (const [y, dir] of lanes) for (const phase of v.pass ? [0] : [0, 0.125]) {
      W.place({ s: H.C.GATE_THETA[0] * R - 90, y: 0, rho: R }, 0);
      for (let k = 0; k < 3600 && (k < (v.pass ? 600 : 120) || !O.world.gate(0).doors.every((d) => d.position < 0.01) || door.leaf() > 0.01); k++) W.frame(1 / 60, false);
      sd.blockedCause = null; sd.blockedN = 0;
      const r = W.sprintCross({ gi: 0, y, dir, belt, speed, dt, phase, lag, approach: 120 });
      const stopped = !r.passed && r.end < 0 && r.end > -2 && r.collisions >= 1 && r.minSpeed < 1;
      const row = { fps: Math.round(1 / dt), lagMs: lag * 1000, lane: y, dir, tickPhase: phase, passed: r.passed, collisions: r.collisions, end: r.end, minSpeed: +r.minSpeed.toFixed(1), speedAtGate: r.speedAtGate === undefined ? null : +r.speedAtGate.toFixed(1), cause: sd.blockedCause || null };
      rows.push(row); log('  ' + JSON.stringify(row));
      const good = v.pass ? r.passed && r.collisions === 0 && r.minSpeed >= 0.75 * speed : stopped && v.cause.test(sd.blockedCause || '');
      if (!good) fails.push(Object.assign({ variant: v.id }, row));
    }
    const bad = rows.filter((x) => fails.some((f) => f.variant === v.id && f.fps === x.fps && f.lagMs === x.lagMs && f.lane === x.lane && f.tickPhase === x.tickPhase));
    check('A49 ' + v.id + ' at 22 m/s: ' + (v.pass ? 'healthy control passes with zero collisions' : 'every one of ' + rows.length + ' crossings (30/60 fps x lag 0/100 ms x 2 lanes x 2 phases) stops at the leaf face, raises door-blocked and names the cause (' + v.cause + ')'), bad.length === 0, bad.slice(0, 3));
    check('A49 ' + v.id + ': no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3));
  }
}

// Note: Home Core exits (spec F1, H1, A57): from the cabin C-09 doorway both exits to the Ring Deck are walked with the real capsule.
// Note: Stairs: planned over the 60 steps.
// Note: Lift: the REAL level lift (scripts/lib/lift-route.cjs): walk to the Home Core call button, press it through the ops model, wait for car and doors, board, press the car button, ride, exit at the Ring Deck stop; then a second scenario trips the supplying breaker mid-ride.
// Usage: homecore [stairs] [lift] [trip] [mutant:instant-car | mutant:landing-door] (no scenario word = all three). Times at 2.4 m/s.
// Note: stairs baseline from thread-012/implement-routes.md and the run before the lift conversion (94 m, 38.5 s, deck at 30.7 s, onward 798 m, 331.9 s); the stairs must stay within the tolerances.
const HOME_BASE = { m: 94, sec: 38.5, deckSec: 30.7, onwardM: 798, onwardSec: 331.9, tol: { m: 3, sec: 3, onwardM: 6, onwardSec: 12 } };
async function runHomeCore() {
  const args = process.argv.slice(2), only = ['stairs', 'lift', 'trip'].filter((k) => args.includes(k)), want1 = (k) => !only.length || only.includes(k);
  const mutant = (args.find((a) => a.startsWith('mutant:')) || '').slice(7) || null;
  const near = (a, b, t) => Math.abs(a - b) <= t;
  // Note: both exits then continue on the same walkway to the A1 gate and the Ops terminal (the opening route cabin -> Ring Deck -> Operations).
  const onward = (W, name) => {
    const ops = resolveStop(W, 'walk:lane:term.ops.main').p, opsT = resolveStop(W, 'term.ops.main').p;
    const rr = W.plan(W.cur(), ops, { cell: 1, yBand: [-12, 12], goalRho: ops.rho, tol: 1, maxExpand: 1.5e6 }), r3 = rr.ok ? W.plan(ops, opsT, { cell: 0.2, goalRho: opsT.rho, tol: 0.6, maxExpand: 1.5e6 }) : rr;
    check('Home Core ' + name + ': onward grid path to Operations over A1', rr.ok && r3.ok, rr.ok ? (r3.ok ? { m: +(rr.length + r3.length).toFixed(0) } : r3.reason) : rr.reason);
    if (!(rr.ok && r3.ok)) return null;
    const w3 = W.walk(rr.points.concat(r3.points), { maxSec: 1200 }), m = rr.length + r3.length;
    log('  walkway -> Ops terminal: ' + w3.gameSec + ' s, ' + m.toFixed(0) + ' m, slowest door wait ' + Math.max(0, ...[...w3.doors.values()].map((d) => (d.closedNearFrames || 0) / 60)).toFixed(2) + ' s');
    check('Home Core ' + name + ': onward walk to Operations ok', w3.ok, { stalls: w3.stalls.length, falls: w3.falls });
    return { m, sec: w3.gameSec };
  };
  if (want1('stairs')) {
    const W = await boot(), H = W.H, R = W.R;
    const cabin = resolveStop(W, 'place:home-cabin').p, lane = resolveStop(W, 'lane:portal-exit').p;
    log('\n=== HOME CORE EXIT: stairs ===');
    W.place(cabin, 0);
    const r = W.plan(cabin, lane, { cell: 0.2, goalRho: lane.rho, tol: 0.6, maxExpand: 1.5e6 });
    check('Home Core stairs: grid path cabin -> Ring Deck exit lane', r.ok, r.ok ? { m: +r.length.toFixed(0), doors: r.doors } : r.reason);
    if (r.ok) {
      const w = W.walk(r.points, { maxSec: 600, markRho: R + 0.3 });
      log('  cabin -> Ring Deck lane: ' + w.gameSec + ' s, reached the deck (rho<=R+0.3) at ' + (w.tMark === undefined ? '-' : (w.tMark / 60).toFixed(1)) + ' s, path ' + r.length.toFixed(0) + ' m, doors ' + r.doors.join(','));
      for (const [id, d] of w.doors) log('  door ' + id + ': near ' + (d.tNear === undefined ? '-' : (d.tNear / 60).toFixed(1)) + 's pass ' + (d.tPass === undefined ? '-' : (d.tPass / 60).toFixed(1)) + 's closedWithin1.2m=' + ((d.closedNearFrames || 0) / 60).toFixed(2) + 's openAtPass=' + d.openAtPass);
      check('Home Core stairs: walked to the Ring Deck with the real capsule, no stall, no fall, deck reached', w.ok && w.tMark !== undefined, { sec: w.gameSec, stalls: w.stalls.length, falls: w.falls });
      check('Home Core stairs: unchanged against the thread-012 baseline (path ' + HOME_BASE.m + ' m +-' + HOME_BASE.tol.m + ', walk ' + HOME_BASE.sec + ' s +-' + HOME_BASE.tol.sec + ', deck at ' + HOME_BASE.deckSec + ' s +-' + HOME_BASE.tol.sec + ')', near(r.length, HOME_BASE.m, HOME_BASE.tol.m) && near(w.gameSec, HOME_BASE.sec, HOME_BASE.tol.sec) && w.tMark !== undefined && near(w.tMark / 60, HOME_BASE.deckSec, HOME_BASE.tol.sec), { m: +r.length.toFixed(1), sec: w.gameSec, deckSec: w.tMark === undefined ? null : +(w.tMark / 60).toFixed(1) });
      const on = onward(W, 'stairs');
      if (on) check('Home Core stairs: onward leg unchanged against the baseline (' + HOME_BASE.onwardM + ' m +-' + HOME_BASE.tol.onwardM + ', ' + HOME_BASE.onwardSec + ' s +-' + HOME_BASE.tol.onwardSec + ')', near(on.m, HOME_BASE.onwardM, HOME_BASE.tol.onwardM) && near(on.sec, HOME_BASE.onwardSec, HOME_BASE.tol.onwardSec), { m: +on.m.toFixed(1), sec: on.sec });
    }
    check('Home Core stairs: no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3));
  }
  const LR = require('./lib/lift-route.cjs');
  const ctx = {
    boot, check, log,
    cabinP: (W) => resolveStop(W, 'place:home-cabin').p, laneP: (W) => resolveStop(W, 'lane:portal-exit').p,
    plan: (W, a, b, tol) => W.plan(a, b, { cell: 0.2, goalRho: b.rho, tol: tol || 0.6, maxExpand: 1.5e6 }),
  };
  if (want1('lift')) {
    log('\n=== HOME CORE EXIT: lift (real level lift' + (mutant ? ', MUTANT ' + mutant : '') + ') ===');
    const res = await LR.homeLift(ctx, { trip: null, mutant });
    if (res.W && res.exitDeck) { const on = res.W && onward(res.W, 'lift'); if (on) log('  lift route total cabin -> Ops terminal: ' + (res.total + on.sec).toFixed(1) + ' s'); }
    if (res.W) check('Home Core lift: no engine errors', res.W.H.errors.length === res.W.errorsBefore, res.W.H.errors.slice(0, 3));
  }
  if (want1('trip')) {
    log('\n=== HOME CORE LIFT: supplying breaker trips mid-ride' + (mutant ? ' (MUTANT ' + mutant + ')' : '') + ' ===');
    const res = await LR.homeLift(ctx, { trip: 4, mutant });
    if (res.W) check('Home Core lift breaker trip: no engine errors', res.W.H.errors.length === res.W.errorsBefore, res.W.H.errors.slice(0, 3));
  }
}

// Note: F2 register check: every listed id exists with the facility, room and sector (index+1) the spec names; below-deck destinations carry their Ring Deck portal label.
const F2 = [
  ['term.ops.main', 1, 'Operations Centre', 'OPERATIONS'], ['term.comms.prog', 1, 'Operations Centre', 'COMMS'], ['term.flight.prog', 1, 'Operations Centre', 'FLIGHT DIRECTOR'], ['term.computers.prog', 1, 'Operations Centre', 'SECTOR COMPUTERS'],
  ['term.thermal.prog', 4, 'Machine Hall 1', 'CONTROL ROOM 1'], ['doc.thermal', 4, 'Machine Hall 1', 'CONTROL ROOM 1'],
  ['term.power.prog', 4, 'Switchgear & Storage', 'SWITCHGEAR'], ['doc.power', 4, 'Power Conditioning', 'POWER CONTROL'],
  ['term.robotics.prog', 6, 'Fabrication Hall', 'FABRICATION HALL'], ['doc.robotics', 6, 'Fabrication Hall', 'FABRICATION HALL'],
  ['term.stores.vault', 6, 'Spares Vault', 'RECEIVING · RFID'], ['term.stores', 3, 'Aquaponics & Stores', 'OFFICE'],
  ['term.docking.prog', 6, 'Hull Access', 'LOCK CONTROL'], ['doc.docking', 6, 'Hull Access', 'LOCK CONTROL'],
  ['term.science.prog', 2, 'Observatory', 'CONTROL ROOM'], ['doc.science', 2, 'Observatory', 'CONTROL ROOM'], ['info.labs', 2, 'Science Wing', 'SCIENCE OFFICES'],
  ['term.garden.prog', 3, 'Grow Hall A', 'LED CONTROL · SEEDLINGS'], ['doc.garden', 3, 'Grow Hall A', 'LED CONTROL · SEEDLINGS'],
  ['term.water.prog', 5, 'Water Recovery', 'PUMPS · FILTERS'], ['doc.water', 5, 'Water Recovery', 'PUMPS · FILTERS'],
  ['term.lifesupport.prog', 5, 'ECLSS-A', 'ATMOSPHERE CONTROL CENTRE'], ['doc.lifesupport', 5, 'ECLSS-A', 'ATMOSPHERE CONTROL CENTRE'],
  ['info.medical', 1, 'Medical Centre', 'COUNSELING'], ['info.haven', 1, 'Haven A', 'SHELTER COMMONS'],
  ['term.ops.alt', 4, 'Haven D', 'ALT OPS'],
];
async function runRegister() {
  const W = await boot({ settle: false }), O = W.O, H = W.H;
  log('\n=== F2 REGISTER ===');
  for (const [id, sec, fac, room] of F2) {
    const t = O.term.get(id);
    check('F2 ' + id + ' exists', !!t);
    if (!t) continue;
    check('F2 ' + id + ' sector ' + sec + ', facility ~' + fac + ', room ' + room, t.sector + 1 === sec && String(t.area).includes(fac) && t.room === room, { sector: t.sector + 1, area: t.area, room: t.room });
  }
  for (const id of ['station.thermal', 'station.receiver_service', 'station.fab', 'station.board.s4', 'panel.power.cb.s4.hull', 'panel.bnd.hull_door_4']) {
    const st = O.panelControls && O.panelControls.stations ? O.panelControls.stations() : [];
    check('F2 ' + id + ' exists (station/panel)', !!O.term.get(id) || st.some((x) => x.id === id));
  }
  const labels = H.ring.signs.map((x) => String(x.label));
  for (const want of ['SPARES VAULT · DECK −2 ↓', 'HAVEN D · ALT OPS ↓']) {
    const hit = labels.some((l) => l.replace(/\s+/g, ' ').includes(want)) || (want.startsWith('SPARES') && labels.includes('SPARES VAULT') && labels.includes('DECK −2 ↓')) || (want.startsWith('HAVEN') && labels.some((l) => l.includes('HAVEN D · ALT OPS')));
    check('F2 portal label present on the Ring Deck: ' + want, hit);
  }
  for (const [id, key] of [['term.stores.vault', 'spares'], ['term.ops.alt', 'havenD']]) check('F2 ' + id + ' has a ring descent portal for its level (' + key + ')', !!H.ring.levels[key] && H.ring.walk.stairs.some((q) => Math.abs(q.sP - H.ring.levels[key].sP) < 5), H.ring.levels[key] && H.ring.levels[key].label);
}

// Note: H2 gate "save/load retain the same legitimate boundary states": uses the worker adapter (same worker files and save path as the app).
// Note: A gate closed through the ordinary dispatch path and a default untouched gate must both survive save then restore.
async function runPersist() {
  const vm = require('node:vm');
  const { createSimulation } = require('./lib/simulation.cjs');
  const w1 = createSimulation({ seed: 731, search: '?newrun=1' });
  await w1.init(); await w1.jump(301);
  const ev = (w, src) => vm.runInContext(src, w.sandbox);
  const gate = (w, gi) => ev(w, `(() => { const g = H.ops.world.gate(${gi}); const b = H.ops.atmo.boundary('bnd.gate_' + H.C.GATE_TAGS[${gi}] + '_door_1'); return { mode: g.mode, sealed: g.sealed, membrane: +g.membrane.toFixed(2), leafMode: b.mode, leafPos: +b.position.toFixed(2) }; })()`);
  log('\n=== PERSIST gate boundary states across save/restore ===');
  // Note: the last gate of the table stands in for the closed one (no gate-count literal).
  const LAST = ev(w1, 'H.C.GATE_TAGS.length - 1'), LAST_NAME = ev(w1, `H.C.GATE_NAMES[${ev(w1, 'H.C.GATE_TAGS.length - 1')}]`);
  const before0 = gate(w1, 0), r = ev(w1, `(() => { const r = H.ops.dispatch.set('bnd.gate_' + H.C.GATE_TAGS[${LAST}], 'mode', 'closed', { terminal: 'term.lifesupport.prog' }); return !!r.ok; })()`);
  await w1.jump(120);
  const beforeF2 = gate(w1, LAST), t = ev(w1, 'H.ops.clock.t');
  await w1.command('save.now', ['routes-check']);
  const storage = w1.storage(); w1.close();
  const w2 = createSimulation({ seed: 731, storage, search: '' });
  try {
    await w2.init();
    const afterF2 = gate(w2, LAST), after0 = gate(w2, 0);
    check('persist: ' + LAST_NAME + ' closed through dispatch is accepted', r, r);
    check('persist: ' + LAST_NAME + ' closed gate is sealed before saving', beforeF2.sealed && beforeF2.mode === 'closed', beforeF2);
    check('persist: restored world keeps ' + LAST_NAME + ' closed and sealed (no silent reopening)', afterF2.sealed === true && afterF2.mode === 'closed' && afterF2.leafPos < 0.05, { before: beforeF2, after: afterF2 });
    check('persist: restored world keeps default A1 in auto, stowed, unsealed (no pre-opening, no new lock)', after0.mode === 'auto' && after0.sealed === false && after0.membrane > 0.98 && before0.mode === 'auto', { before: before0, after: after0 });
    check('persist: resume does not advance the clock', Math.abs(ev(w2, 'H.ops.clock.t') - t) < 1e-6, { saved: t, restored: ev(w2, 'H.ops.clock.t') });
  } finally { w2.close(); }
}

// Note: rm-C8 mode table, first match wins (order = the former if-chain); `log` is the name part of the log file; a mode that is not listed runs the leg filter.
const MODES = [
  { word: 'release', log: 'release', run: (want) => require('./lib/release-check.cjs')({ boot, log, check })(want) },
  { word: 'persist', run: () => runPersist() },
  { word: 'register', run: () => runRegister() },
  { word: 'homecore', log: 'homecore', run: () => runHomeCore() },
  { word: 'speed', alt: ['speed22'], run: async (want) => { log('\n=== SPEED A1 ==='); if (want.includes('speed')) await runSpeed(14); if (want.includes('speed22') && want.includes('interlock')) await runInterlock22(); else if (want.includes('speed22')) await runSpeed(22); } },
  { word: 'power', log: 'power', run: () => runPower(0) },
  { word: 'negative', log: 'negative', run: async () => { const n = (await boot({ settle: false })).H.C.GATE_TAGS.length; for (const gi of [0, n - 1]) await runNegative(gi); } },
];
const modeOf = (want) => MODES.find((m) => want.includes(m.word) || (m.alt || []).some((a) => want.includes(a)));
const logName = (want, m) => 'guided-routes-check' + (want.includes('extra') ? '.extra' : want.includes('speed22') ? (want.includes('interlock') ? '.speed22.interlock' : '.speed22') : m && m.log ? '.' + m.log : m && m.word === 'speed' ? '.speed' : want.length ? '.partial' : '') + '.log';

(async () => {
  const argv = process.argv.slice(2), oi = argv.indexOf('--out'), outFile = oi >= 0 ? argv[oi + 1] : null;
  const want = argv.filter((a, i) => !a.startsWith('mutant:') && a !== '--out' && !(oi >= 0 && i === oi + 1));
  const mutArgs = process.argv.slice(2).filter((a) => a.startsWith('mutant:'));
  if (mutArgs.length > 1) mut.broken(mutArgs.join(' '), 'one mutant word per run');
  const m = modeOf(want);
  if (m) await m.run(want);
  else {
    const legs = LEGS.filter((def) => (want.length ? (want.includes('extra') ? def.extra : want.some((q) => def.name.toLowerCase().includes(q.toLowerCase()))) : !def.extra));
    // Note: F-routes-8 a filter that selects no leg is a failure, not a silent pass.
    const modeLegs = DEST.CONNECTIONS.filter((c) => c.mode && (want.length ? (want.includes('extra') ? c.extra : want.some((q) => c.name.toLowerCase().includes(q.toLowerCase()))) : !c.extra));
    check('leg filter selects at least one leg (' + (want.join(' ') || 'default') + ')', legs.length + modeLegs.length > 0, LEGS.map((d) => d.name).concat(DEST.CONNECTIONS.filter((c) => c.mode).map((c) => c.name)));
    for (const def of legs) await runLeg(def);
    for (const c of modeLegs) await runModeLeg(c);
  }
  if (outFile) { fs.writeFileSync(outFile, JSON.stringify({ note: 'Note: route evidence per F2 connection (Simulation verified + geometric; not a browser walk)', connections: EVIDENCE }, null, 1) + '\n'); log('WROTE ' + outFile + ' (' + EVIDENCE.length + ' records)'); }
  log('\nfailures: ' + failures);
  // Note: a filtered run never overwrites the full log.
  const logDir = process.env.ROUTES_LOG_DIR || os.tmpdir();
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, logName(want, m)), out.join('\n') + '\n');
  // Note: mutant runs end through lib/mutate.cjs (kill marker, survived, error); plain runs keep exit 0/1.
  if (MUTANT_RUN) { if (failures) mut.killed(MUTANT_RUN, out.find((l) => l.startsWith('FAIL '))); else mut.survived(MUTANT_RUN, 'no check failed'); }
  process.exitCode = failures ? 1 : 0;
})().catch((e) => { if (MUTANT_RUN) mut.broken(MUTANT_RUN, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e); console.error(e.stack); process.exitCode = 2; });
