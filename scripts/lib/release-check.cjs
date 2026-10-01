'use strict';
// Note: used by guided-routes-check.cjs mode 'release'; ctx = { boot, log, check }.
module.exports = function releaseCheck(ctx) {
const { boot, log, check } = ctx;
// Note: G16/H13/A56 battery-backed gate emergency release (C-032). Evidence: Simulation verified + geometric (real 08-physics capsule, real plant, ordinary control press path); NOT a browser walk.
// Attention: fixtures that have no ordinary path (a pressure difference with a stowed membrane, a jammed leaf) patch plant state and are marked FIXTURE below.
const GATE_CELL = [0, 1]; // Note: gates A1 and A2 bound the Sector 1 ring cell and share power.cb.s1.boundaries.
const relId = (H, gi, f) => 'bnd.gate_' + H.C.GATE_TAGS[gi] + '.release_' + f + '_button';
const relLeaf = (H, gi) => 'bnd.gate_' + H.C.GATE_TAGS[gi] + '_door_1';
const fr = (W, sec) => { for (let k = 0; k < Math.round(sec * 60); k++) W.frame(1 / 60, false); };
const adv = (O, sec) => { if (sec > 0) O.advance(sec, Math.ceil(sec / O.clock.DT) + 2); };
const relView = (W, gi) => W.O.world.gate(gi).release;
const relRows = (W, gi) => W.H.structure.gatePanelRows(gi, W.H.C.GATE_THETA[gi]) || [];
const rowOf = (rows, k) => (rows.find((r) => r[0] === k) || [])[1];
// Note: press = the player's two actions (lift the guard, press) through the same operate path as the E key.
function pressRelease(W, id) { W.O.panelControls.operate(id, 'lift', { by: 'player' }); return W.O.panelControls.operate(id, undefined, { by: 'player' }); }
const errOf = (ev) => (ev && ev.delivered && ev.delivered[0] && ev.delivered[0].error) || null;
const resOf = (ev) => (ev && ev.delivered && ev.delivered[0] && ev.delivered[0].result) || null;
function walkTo(W, to, sec, cell) {
  const r = W.plan(W.cur(), to, { cell: cell || 0.2, goalRho: W.R, tol: cell > 0.3 ? 1 : 0.6, yBand: cell > 0.3 ? [-12, 12] : undefined, maxExpand: 1.5e6 });
  if (!r.ok) return { ok: false, plan: r, stalls: [] };
  return Object.assign({ plan: r }, W.walk(r.points, { maxSec: sec }));
}
// Note: (5) all 24 stations: floor under the footprint, no ring obstacle in footprint or operator zone (same samples as 95 footWhy), stand point reachable from the walkway lane of its face.
function releaseGeometry(ck, W) {
  const H = W.H, O = W.O, R = W.R, HD = 0.14, hw = 0.2, P = O.panelControls;
  ck('station poses are exposed for all 12 gates x 2 faces', typeof P.gatePose === 'function' && typeof H.phys.obstaclesNear === 'function');
  let own = null;
  const hit = (s, y, m) => {
    for (const o of H.phys.obstaclesNear('ring', s, y, 3) || []) {
      if (Math.abs((o.rho0 === undefined ? R : o.rho0) - R) > 1.2) continue;
      if (o.tag === 'ops-controls' && own && Math.hypot(W.wrap(o.s - own.s), o.y - own.y) < 0.05) continue; // Note: the station's own collider is not an obstacle to itself.
      const ds = W.wrap(s - o.s), dy = y - o.y;
      if (o.type === 'circle') { if (Math.hypot(ds, dy) < o.r + m) return o; } else { const ca = Math.cos(o.angle || 0), sa = Math.sin(o.angle || 0); if (Math.abs(ds * ca + dy * sa) < o.hw + m && Math.abs(-ds * sa + dy * ca) < o.hd + m) return o; }
    }
    return null;
  };
  const placed = P.stations().filter((x) => /^station\.gate_/.test(x.id));
  ck('all 24 release stations are placed (position published, collider registered)', placed.length === 24 && placed.every((x) => x.placed), placed.filter((x) => !x.placed).map((x) => x.id));
  const bad = [];
  for (let gi = 0; gi < 12; gi++) for (const f of ['a', 'b']) {
    const p = P.gatePose(gi, f), n = p.n, w = [-n[1], n[0]], sG = H.C.GATE_THETA[gi] * R;
    own = p;
    let why = null;
    for (let a = -1; a <= 1 && !why; a += 0.25) for (const b of [-HD, 0, HD]) {
      const s = p.s + w[0] * a * hw + n[0] * b, y = p.y + w[1] * a * hw + n[1] * b, g = W.ground(s, y, R);
      if (hit(s, y, 0.03)) { why = 'obstacle'; break; }
      if (!g || Math.abs(g.rho - R) > 0.12) { why = 'floor'; break; }
    }
    const stand = { s: p.s + n[0] * 0.75, y: p.y + n[1] * 0.75, rho: R };
    if (!why) for (const [da, db] of [[0, 0.7], [0.3, 0.7], [-0.3, 0.7], [0, 1.1]]) { const s = p.s + w[0] * da + n[0] * db, y = p.y + w[1] * da + n[1] * db; if (hit(s, y, 0.1) || !W.free(s, y, R)) { why = 'operator zone'; break; } }
    if (!why && Math.sign(p.s - sG) !== Math.sign(n[0])) why = 'wrong face';
    if (!why) {
      const lane = { s: stand.s + n[0] * 8, y: 0, rho: R }, r = W.plan(lane, stand, { cell: 0.2, tol: 0.6, goalRho: R, maxExpand: 4e5 });
      if (!r.ok) why = 'stand not reachable from the lane (' + r.reason + ')';
    }
    if (why) bad.push(H.C.GATE_NAMES[gi] + f + ': ' + why);
  }
  ck('(5) all 24 release stations: on the floor, clear of ring obstacles, operator zone free, stand point reachable from the lane', bad.length === 0, bad.slice(0, 6));
}
// Note: (1)(2) A56: the enclosed-cell fixture. mutant: null | 'handler' (release handler removed) | 'powered' (release replaced by an ordinary open request that needs gate power).
async function releaseEnclosed(ck, mutant, quick) {
  const W = await boot(), H = W.H, O = W.O, R = W.R, sG = (gi) => H.C.GATE_THETA[gi] * R;
  const subId = (gi, f) => 'native.gate_release.' + relId(H, gi, f);
  if (mutant) for (let gi = 0; gi < 12; gi++) for (const f of ['a', 'b']) {
    O.events.unsubscribe(subId(gi, f));
    if (mutant === 'powered') O.events.subscribe(relId(H, gi, f), 'PRESSED', () => { const s = O.plant.S.bnd[relLeaf(H, gi)]; s.mode = 'open'; s.req = 1; return { note: 'ordinary open request' }; }, { id: subId(gi, f), kind: 'native' });
  }
  if (!mutant) releaseGeometry(ck, W);
  const cb = O.power.circuit(O.power.circuitOf(relLeaf(H, 0))).feeder;
  ck('both Sector 1 gates hang on the same breaker ' + cb + ' (' + O.power.circuitOf(relLeaf(H, 1)) + ')', O.power.circuitOf(relLeaf(H, 1)) === O.power.circuitOf(relLeaf(H, 0)));
  const rOpen = O.dispatch.call(cb, 'open', {}, { terminal: 'term.power.prog' });
  adv(O, 30);
  for (const gi of GATE_CELL) { const b = O.atmo.boundary(relLeaf(H, gi)); ck('gate ' + H.C.GATE_NAMES[gi] + ' leaf unpowered and shut with ' + cb + ' open', b.powered === false && b.position < 0.05, { powered: b.powered, pos: b.position, open: rOpen && rOpen.ok }); }
  const span = W.wrap(sG(1) - sG(0)), mid = sG(0) + span / 2;
  ck('Sector 1 cell lies between A1 and A2 (A2 at +s of A1)', span > 20, span);
  const cases = [{ gi: 0, f: 'b', inside: true, dir: -1 }, { gi: 1, f: 'a', inside: true, dir: 1 }, { gi: 0, f: 'a', inside: false, dir: 1 }, { gi: 1, f: 'b', inside: false, dir: -1 }];
  for (const c of quick ? cases.slice(0, 1) : cases) {
    const nm = H.C.GATE_NAMES[c.gi] + ' side ' + c.f.toUpperCase() + (c.inside ? ' from inside the cell' : ' from outside'), id = relId(H, c.gi, c.f), leaf = relLeaf(H, c.gi), p = O.panelControls.gatePose(c.gi, c.f);
    const stand = { s: p.s + p.n[0] * 0.75, y: p.y + p.n[1] * 0.75, rho: R }, start = c.inside ? { s: mid, y: 0, rho: R } : { s: sG(c.gi) + (c.f === 'a' ? -15 : 15), y: 0, rho: R };
    W.solidGates = GATE_CELL;
    W.place(start, 0);
    const reach = W.plan(start, stand, { cell: 0.5, yBand: [-12, 12], goalRho: R, tol: 1, maxExpand: 1.5e6 });
    ck(nm + ': stand point of the release reachable without crossing the unpowered gates', reach.ok, reach.ok ? Math.round(reach.length) + ' m' : reach.reason);
    if (!reach.ok) { W.solidGates = null; continue; }
    const w0 = W.walk(reach.points, { maxSec: 300 });
    W.solidGates = null;
    ck(nm + ': capsule walked to the release', w0.ok, { stalls: w0.stalls.length });
    const before = O.atmo.boundary(leaf), cyc0 = relView(W, c.gi).cycles;
    const ev = pressRelease(W, id), t0 = O.clock.t;
    ck(nm + ': press delivered and accepted by the release unit (no error)', !!ev && ev.status === 'delivered' && !errOf(ev) && /released/.test(resOf(ev) || ''), { status: ev && ev.status, res: resOf(ev), err: errOf(ev) });
    fr(W, 3);
    const rows = relRows(W, c.gi);
    ck(nm + ': leaf opened on the battery while the breaker is open (leaf still reports no supply)', O.atmo.boundary(leaf).position > 0.95 && before.powered === false && O.atmo.boundary(leaf).powered === false, { pos: O.atmo.boundary(leaf).position });
    ck(nm + ': F3 panel shows the RELEASE row with held time', /HELD/.test(rowOf(rows, 'RELEASE') || ''), rowOf(rows, 'RELEASE'));
    const to = { s: sG(c.gi) + c.dir * 6, y: 0, rho: R }, w = walkTo(W, to, 40, 0.2), ds = W.wrap(W.cur().s - sG(c.gi));
    ck(nm + ': capsule passed the leaf (crossed to the other side, no stall)', !!w.ok && Math.sign(ds) === Math.sign(c.dir) && Math.abs(ds) > 1.5 && w.stalls.length === 0, { ds: +ds.toFixed(1), stalls: w.stalls && w.stalls.length });
    adv(O, Math.max(0, t0 + 100 - O.clock.t));
    const mid100 = O.atmo.boundary(leaf).position, st100 = relView(W, c.gi).state;
    adv(O, Math.max(0, t0 + 135 - O.clock.t));
    const post = O.atmo.boundary(leaf).position, v = relView(W, c.gi);
    ck(nm + ': leaf held open at t+100 s, closed again by t+135 s (battery drives it back, circuit still dead)', mid100 > 0.98 && st100 === 'released' && post < 0.05, { mid100, st100, post });
    ck(nm + ': one cycle used, state no longer released, observation carries the last release', v.cycles === cyc0 - 1 && v.state !== 'released' && v.last && v.last.ok === true, v);
  }
  if (quick) return;
  const c0 = relView(W, 0).charge, pw = O.dispatch.call(cb, 'close', {}, { terminal: 'term.power.prog' });
  adv(O, 60);
  const v1 = relView(W, 0);
  ck('(2) breaker closed again: close accepted, battery recharges from the gate circuit (state charging, charge rising)', !!(pw && pw.ok) && v1.state === 'charging' && v1.charge > c0 + 1, { state: v1.state, before: +c0.toFixed(1), after: +v1.charge.toFixed(1) });
  adv(O, 1300);
  const v2 = relView(W, 0);
  ck('(2) after ~22 min powered the battery is full again (3 of 3 cycles, ready)', v2.cycles === 3 && v2.state === 'ready', v2);
  ck('enclosed-cell: no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3));
}
// Note: (3)(4) refusals with truthful reasons and program independence, on gates A1/A2 with power.cb.s1.boundaries open.
async function releaseRefusals(ck) {
  const W = await boot(), H = W.H, O = W.O, R = W.R, S = O.plant.S, sG = (gi) => H.C.GATE_THETA[gi] * R;
  const T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id;
  const cb = O.power.circuit(O.power.circuitOf(relLeaf(H, 0))).feeder;
  // Note: the deployed membrane must be set before the breaker opens (the cassette drive is on the same circuit).
  const rm = O.dispatch.set('bnd.gate_a1_membrane', 'mode', 'closed', { terminal: T });
  adv(O, 150);
  O.dispatch.call(cb, 'open', {}, { terminal: 'term.power.prog' });
  adv(O, 30);
  const noCross = (gi, dir, nm) => { W.place({ s: sG(gi) - dir * 4, y: 0, rho: R }, 0); const pts = []; for (let d = -4; d <= 4; d += 0.5) pts.push({ s: sG(gi) + dir * d, y: 0, rho: R }); W.walk(pts, { maxSec: 12 }); const ds = W.wrap(W.cur().s - sG(gi)); ck(nm + ': capsule did not cross', dir * ds < 1.0, +ds.toFixed(1)); };
  const refuse = (gi, f, code, re, nm) => {
    const leaf = relLeaf(H, gi), c0 = relView(W, gi).cycles, ev = pressRelease(W, relId(H, gi, f)); fr(W, 2);
    const stt = O.panelControls.status(relId(H, gi, f)), v = relView(W, gi), rows = relRows(W, gi);
    ck(nm + ': refused with ' + code + ' and a truthful reason, battery untouched, leaf shut', errOf(ev) === code && re.test(resOf(ev) || '') && O.atmo.boundary(leaf).position < 0.05 && v.cycles === c0 && v.last && v.last.ok === false, { err: errOf(ev), res: resOf(ev), cycles: v.cycles, pos: O.atmo.boundary(leaf).position });
    ck(nm + ': control feedback says Blocked and F3 panel carries a RELEASE row', stt && stt.state === 'blocked' && !!rowOf(rows, 'RELEASE'), { status: stt && stt.text, row: rowOf(rows, 'RELEASE') });
  };
  ck('membrane closed through ordinary dispatch', !!(rm && rm.ok) && S.bnd['bnd.gate_a1_membrane'].pos < 0.02, S.bnd['bnd.gate_a1_membrane'].pos);
  refuse(0, 'b', 'E-BND-0412', /[Mm]embrane/, 'A1 deployed membrane');
  noCross(0, 1, 'A1 deployed membrane');
  // FIXTURE: a pressure difference with a stowed membrane has no ordinary path (the open arch equalises); the compartment inventory is scaled and the press follows at once.
  const cidA = O.atmo.compartmentAt(H.geo.cyl(H.C.GATE_THETA[1] - 12 / R, 0, R - 1.5)), n0 = S.comp[cidA].n.slice();
  const scale = (k) => { S.comp[cidA].n = n0.map((x) => x * k); };
  scale(0.85);
  const dp = Math.abs(O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[1] - 12 / R, 0, R - 1.5)).pressureKPa - O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[1] + 12 / R, 0, R - 1.5)).pressureKPa);
  ck('FIXTURE pressure difference across A2 is above the 2 kPa threshold', dp > 2, +dp.toFixed(2));
  refuse(1, 'a', 'E-BND-0411', /kPa/, 'A2 pressure difference');
  // (4) program independence: the software settings cannot raise the hardware threshold.
  const leaf1 = relLeaf(H, 1), r1 = O.dispatch.set(leaf1, 'dp_limit', 200, { terminal: T }), r2 = O.dispatch.set(leaf1, 'interlock_enabled', false, { terminal: T });
  log('  dp_limit 200 ok=' + (r1 && r1.ok) + ', interlock_enabled false ok=' + (r2 && r2.ok));
  refuse(1, 'b', 'E-BND-0411', /kPa/, 'A2 pressure difference with dp_limit 200 and interlock_enabled false written');
  scale(1);
  adv(O, 120);
  const dp2 = Math.abs(O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[1] - 12 / R, 0, R - 1.5)).pressureKPa - O.atmo.reading(H.geo.cyl(H.C.GATE_THETA[1] + 12 / R, 0, R - 1.5)).pressureKPa);
  ck('FIXTURE pressure restored (the open arch equalises) before the jam and battery tests', dp2 < 1, +dp2.toFixed(2));
  for (const [k, v, code, re, what] of [['jam', true, 'E-BND-0413', /jammed/, 'jammed leaf'], ['cond', 0, 'E-BND-0413', /damaged/, 'damaged leaf']]) {
    const keep = S.bnd[leaf1][k]; S.bnd[leaf1][k] = v; // FIXTURE: state patch (no ordinary jam path in this harness)
    refuse(1, 'a', code, re, 'A2 ' + what);
    S.bnd[leaf1][k] = keep;
  }
  // Depleted battery on A2: three accepted releases, the fourth refused.
  for (let k = 1; k <= 3; k++) { const ev = pressRelease(W, relId(H, 1, k % 2 ? 'a' : 'b')); ck('A2 release ' + k + ' of 3 accepted', !errOf(ev) && /released/.test(resOf(ev) || ''), { err: errOf(ev), res: resOf(ev) }); adv(O, 125); }
  const vd = relView(W, 1);
  ck('A2 battery depleted after three releases (0 cycles, state depleted, charge ~0)', vd.cycles === 0 && vd.state === 'depleted', vd);
  refuse(1, 'a', 'E-BND-0410', /[Bb]attery depleted/, 'A2 depleted battery');
  ck('A2 depleted: control feedback text names the battery', /battery/i.test((O.panelControls.status(relId(H, 1, 'a')) || {}).text || ''), (O.panelControls.status(relId(H, 1, 'a')) || {}).text);
  ck('A2 depleted: F3 panel RELEASE row says BATTERY DEPLETED', rowOf(relRows(W, 1), 'RELEASE') === 'BATTERY DEPLETED', rowOf(relRows(W, 1), 'RELEASE'));
  noCross(1, 1, 'A2 depleted battery');
  // (4) static independence.
  const id = relId(H, 0, 'a'), subs = O.events.subscribers(id, '*'), dev = O.equip.get('bnd.gate_a1.release'), cat = O.catalog.get('GATE_REL', 1);
  ck('(4) release control has exactly one receiver and it is native (no program binding)', subs.length === 1 && subs.every((s) => s.kind === 'native' && !s.program), subs);
  ck('(4) release unit interface has observations only (no setting, no operation to disable it)', !!cat && Object.values(cat.members).every((m) => m.kind === 'obs') && !!dev, cat && Object.values(cat.members).map((m) => m.kind));
  ck('refusals: no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3));
}
// Note: (6) the battery and the hold survive save/restore; an older save without the release state loads with full batteries.
async function releasePersist(ck) {
  const vm = require('node:vm');
  const { createSimulation } = require('./simulation.cjs');
  const w1 = createSimulation({ seed: 731, search: '?newrun=1' });
  await w1.init(); await w1.jump(301);
  const ev = (w, src) => vm.runInContext(src, w.sandbox);
  ev(w1, `(() => { const O = H.ops, cb = O.power.circuit(O.power.circuitOf('bnd.gate_a1_door_1')).feeder; O.dispatch.call(cb, 'open', {}, { terminal: 'term.power.prog' }); })()`);
  await w1.jump(30);
  ev(w1, `(() => { const P = H.ops.panelControls, id = 'bnd.gate_a1.release_b_button'; P.operate(id, 'lift', { by: 'player' }); P.operate(id, undefined, { by: 'player' }); })()`);
  await w1.jump(20);
  const view = (w) => JSON.parse(ev(w, `JSON.stringify((() => { const r = H.ops.world.gate(0).release; return { cycles: r.cycles, state: r.state, hold: Math.round(r.holdLeft), pos: +H.ops.atmo.boundary('bnd.gate_a1_door_1').position.toFixed(2) }; })())`));
  const before = view(w1);
  await w1.command('save.now', ['release-check']);
  const storage = w1.storage(); w1.close();
  const w2 = createSimulation({ seed: 731, storage, search: '' });
  try {
    await w2.init();
    const after = view(w2);
    ck('(6) restored world keeps the battery (2 of 3), the running cycle and its hold', before.cycles === 2 && after.cycles === 2 && after.state === 'released' && Math.abs(after.hold - before.hold) <= 1 && after.pos > 0.95, { before, after });
  } finally { w2.close(); }
  // Note: old-save tolerance: the saved plant part loses its grel key and the world must still load with full batteries.
  const keys = Object.keys(storage || {}), plantKey = keys.find((k) => { try { const s = typeof storage[k] === 'string' ? storage[k] : null; return s && s.indexOf('"grel"') > 0; } catch (e) { return false; } });
  if (!plantKey) { log('  (6) old-save variant: storage layout has no plain-JSON key holding grel (keys ' + keys.join(',') + '); not run'); return; }
  const st2 = Object.assign({}, storage);
  const stripGrel = (txt) => { const o = JSON.parse(txt); const walk = (x) => { if (x && typeof x === 'object') { if (x.grel && x.bnd) delete x.grel; for (const k of Object.keys(x)) walk(x[k]); } }; walk(o); return JSON.stringify(o); };
  st2[plantKey] = stripGrel(storage[plantKey]);
  const w3 = createSimulation({ seed: 731, storage: st2, search: '' });
  try {
    await w3.init();
    const old = view(w3);
    ck('(6) old save without the release state loads with full batteries (3 of 3, ready)', old.cycles === 3 && old.state !== 'released', old);
  } finally { w3.close(); }
}
async function runRelease(want) {
  log('\n=== RELEASE (C-032, A56, H13) ===');
  await releaseEnclosed(check, null, false);
  await releaseRefusals(check);
  await releasePersist(check);
  if (want.includes('mutants')) {
    for (const m of ['handler', 'powered']) {
      let fails = 0; const local = (name, ok, detail) => { if (!ok) fails++; log('  [mutant ' + m + '] ' + (ok ? 'pass ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 160))); };
      log('\n--- MUTANT ' + m + ' (first enclosed-cell case only) ---');
      await releaseEnclosed(local, m, true);
      check('mutation proof: mutant "' + m + '" is caught by the enclosed-cell fixture (' + fails + ' failing checks)', fails > 0, fails);
    }
  }
}

return runRelease;
};
