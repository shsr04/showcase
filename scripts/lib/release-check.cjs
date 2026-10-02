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
const relView = (W, gi) => W.O.world.gateRelease(gi); // Note: F-OPS-10: the release state is its own view, not part of world.gate.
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
// Note: (5) all stations (2 per gate): floor under the footprint, no ring obstacle in footprint or operator zone (same samples as 95 footWhy), stand point reachable from the walkway lane of its face.
function releaseGeometry(ck, W) {
  const H = W.H, O = W.O, R = W.R, HD = 0.14, hw = 0.2, P = O.panelControls;
  ck('station poses are exposed for every gate of the table x 2 faces', typeof P.gatePose === 'function' && typeof H.phys.obstaclesNear === 'function');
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
  ck('all ' + 2 * H.C.GATE_TAGS.length + ' release stations are placed (position published, collider registered)', placed.length === 2 * H.C.GATE_TAGS.length && placed.every((x) => x.placed), placed.filter((x) => !x.placed).map((x) => x.id));
  const bad = [];
  for (let gi = 0; gi < H.C.GATE_TAGS.length; gi++) for (const f of ['a', 'b']) {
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
  // Note: RC-S6: the header plate (2 x hw + 0.6 m wide, centred on the cabinet) must not overlap the dP gauge disc nor the status panel of its face.
  const kit = H.structure.gateKit, overl = [];
  for (const x of placed) {
    if (plateOverlaps(x, kit)) overl.push(x.id + ' plate ' + (x.y - x.hw - 0.3).toFixed(2) + '..' + (x.y + x.hw + 0.3).toFixed(2));
  }
  ck('RC-S6: no release header plate overlaps the dP gauge disc (' + (kit.gaugeY - kit.gaugeR).toFixed(2) + '..' + (kit.gaugeY + kit.gaugeR).toFixed(2) + ') or the status panel (from ' + (kit.panelY - kit.panelW / 2 - 0.05).toFixed(2) + ' m)', overl.length === 0, overl.slice(0, 4));
  ck('(5) all release stations: on the floor, clear of ring obstacles, operator zone free, stand point reachable from the lane', bad.length === 0, bad.slice(0, 6));
}
// Note: RC-S9 / F-OPS-5: the real drawStatus is run against a recording canvas; every row keeps its label and value apart and the type reaches the legibility floor (em height in metres on the wall).
// Note: floor = 0.05 m value type and 0.04 m label type, i.e. about 12 px / 9 px at 2 m on a 960x540 view with a 60 degree vertical field (234 px/m); a tunable regression guard, not a measurement of a rendered frame.
// Note: the header plate is 2 x hw + 0.6 m wide, centred on the cabinet's lateral position y.
const plateOverlaps = (x, kit) => x.y - x.hw - 0.3 < kit.gaugeY + kit.gaugeR || x.y + x.hw + 0.3 > kit.panelY - kit.panelW / 2 - 0.05;
const EM_VALUE_MIN = 0.05, EM_LABEL_MIN = 0.04;
// Note: the headless VM stubs H.panel, so the real drawStatus (+ cwLine, drawCW) is cut out of 04-material.js by brace matching and run against a recording canvas.
function loadDrawStatus(cwLine) {
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../public/endurance/js/04-material.js'), 'utf8');
  const a = text.indexOf('function drawStatus('), b0 = text.indexOf('function drawCW(');
  if (a < 0 || b0 < a) throw new Error('drawStatus / drawCW not found in 04-material.js');
  let i = text.indexOf('{', text.indexOf(')', b0)), depth = 0, j = i;
  for (; j < text.length; j++) { if (text[j] === '{') depth++; else if (text[j] === '}' && --depth === 0) break; }
  const code = text.slice(a, j + 1);
  const STYLE = { bg: '#000', card: '#111', accent: '#f80', ink: '#fff', dim: '#999', rule: '#444', sans: 'sans', mono: 'mono' };
  const H = { status: { shipTime: () => '00:00:00' }, ops: { cw: { line: () => cwLine || null } }, time: { real: 0 } };
  return new Function('H', 'STYLE', code + '; return drawStatus;')(H, STYLE);
}
function panelLegibility(ck, W, rows, nm, cwLine, kitOver) {
  const H = W.H, kit = kitOver || H.structure.gateKit, pn = kit.panel, calls = [], drawStatus = loadDrawStatus(cwLine);
  const pxOf = (f) => +(/(\d+(?:\.\d+)?)px/.exec(f) || [0, 0])[1];
  const ctx = { font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textBaseline: '', textAlign: 'left', fillRect() {}, strokeRect() {}, measureText(t) { return { width: String(t).length * pxOf(this.font) * 0.6 }; }, fillText(t, x, y) { calls.push({ t: String(t), px: pxOf(this.font), x, y, al: this.textAlign, w: String(t).length * pxOf(this.font) * 0.6 }); } };
  drawStatus(ctx, pn.px, pn.h || pn.px, { title: 'GATE', rows, headK: pn.headK, labelK: pn.labelK, valueK: pn.valueK });
  const m = kit.panelW / pn.px, byRow = rows.map((r) => ({ lab: calls.find((c) => c.t === r[0] && c.al === 'left'), val: calls.find((c) => c.t === String(r[1]) && c.al === 'right') }));
  const bad = byRow.map((x, i) => (!x.lab || !x.val ? rows[i][0] + ': not drawn' : x.lab.x + x.lab.w + 2 > x.val.x - x.val.w ? rows[i][0] + ': label and value overlap' : x.val.y > (pn.h || pn.px) ? rows[i][0] + ': below the canvas' : null)).filter(Boolean);
  const emV = Math.min(...byRow.map((x) => (x.val ? x.val.px * m : 0))), emL = Math.min(...byRow.map((x) => (x.lab ? x.lab.px * m : 0)));
  ck(nm + ': ' + rows.length + ' rows all drawn with label and value apart', bad.length === 0, bad);
  ck(nm + ': value type >= ' + EM_VALUE_MIN + ' m and label type >= ' + EM_LABEL_MIN + ' m on the wall (' + (emV * 1000).toFixed(0) + ' / ' + (emL * 1000).toFixed(0) + ' mm)', emV >= EM_VALUE_MIN - 1e-9 && emL >= EM_LABEL_MIN - 1e-9, { emV, emL, rows: rows.length });
}
// Note: (1)(2) A56: the enclosed-cell fixture. mutant: null | 'handler' (release handler removed) | 'powered' (release replaced by an ordinary open request that needs gate power).
async function releaseEnclosed(ck, mutant, quick) {
  // Note: mutant 'panel-guard' restores the Thread 014 panel guard (cause rows only while the leaf is closed) in the vm copy of 20-structure.js.
  const W = await boot(mutant === 'panel-guard' ? { patch: [PANEL_GUARD] } : {}), H = W.H, O = W.O, R = W.R, sG = (gi) => H.C.GATE_THETA[gi] * R;
  const subId = (gi, f) => 'native.gate_release.' + relId(H, gi, f);
  if (mutant && mutant !== 'panel-guard') for (let gi = 0; gi < H.C.GATE_TAGS.length; gi++) for (const f of ['a', 'b']) {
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
    const before = O.atmo.boundary(leaf), cyc0 = relView(W, c.gi).cycles, rowsDead = relRows(W, c.gi); // Note: the cause rows exist while the leaf is shut with no supply, so they are read before the press.
    const ev = pressRelease(W, id), t0 = O.clock.t;
    ck(nm + ': press delivered and accepted by the release unit (no error)', !!ev && ev.status === 'delivered' && !errOf(ev) && /released/.test(resOf(ev) || ''), { status: ev && ev.status, res: resOf(ev), err: errOf(ev) });
    fr(W, 3);
    const rows = relRows(W, c.gi);
    ck(nm + ': leaf opened on the battery while the breaker is open (leaf still reports no supply)', O.atmo.boundary(leaf).position > 0.95 && before.powered === false && O.atmo.boundary(leaf).powered === false, { pos: O.atmo.boundary(leaf).position });
    ck(nm + ': F3 panel shows the RELEASE row with held time', /HELD/.test(rowOf(rows, 'RELEASE') || ''), rowOf(rows, 'RELEASE'));
    // Note: C-032 AC4 / E-036: the supply cause stays together with the RELEASE row while the released leaf is open (breaker still open).
    if (!mutant || mutant === 'panel-guard') {
      const keep = ['ΔP', 'PRESSURE', 'O2', 'CAUSE', 'SUPPLY', 'CB AT', 'RELEASE'];
      ck(nm + ': F-OPS-4 released leaf open, breaker open: the panel keeps CAUSE, SUPPLY, CB AT, pressure rows and O2 together with RELEASE', keep.every((k) => rowOf(rows, k) !== undefined) && rowOf(rows, 'LEAVES') === 'OPEN', rows.map((r) => r[0] + '=' + r[1]));
      ck(nm + ': F-OPS-4 the cause rows read the same after the release as before it', ['CAUSE', 'SUPPLY', 'CB AT'].every((k) => rowOf(rows, k) !== undefined && rowOf(rows, k) === rowOf(rowsDead, k)), { before: rowsDead.map((r) => r[0] + '=' + r[1]).join(' | '), after: rows.map((r) => r[0] + '=' + r[1]).join(' | ') });
    }
    if (!mutant && c === cases[0]) {
      ck(nm + ': F-OPS-5 unpowered shut gate: the panel keeps the pressure rows (dP, PRESSURE, O2) and adds CAUSE, SUPPLY, CB AT', ['ΔP', 'PRESSURE', 'O2', 'CAUSE', 'SUPPLY', 'CB AT', 'RELEASE'].every((k) => rowOf(rowsDead, k) !== undefined), rowsDead.map((r) => r[0]));
      panelLegibility(ck, W, rowsDead, nm + ': unpowered panel');
      panelLegibility(ck, W, rowsDead, nm + ': unpowered panel with a C&W strip', { cls: 'caution', text: 'CAUTION · PRESSURE DIFFERENCE · SECTOR 1', flash: false, more: 1 });
      // Note: mutants of the RC-S6/S9 asserts: the Thread 013 panel (256x160 px, 1.3 m, small type) and the Thread 013 cabinet row (lateral 4.9 m) must both be reported.
      let f = 0; const loc = (n, ok) => { if (!ok) f++; };
      panelLegibility(loc, W, rowsDead, 'old panel', null, Object.assign({}, W.H.structure.gateKit, { panelW: 1.3, panel: { px: 256, h: 160, headK: 1, labelK: 0.36, valueK: 0.5 } }));
      ck('RC-S9 mutant: the old 256x160 / 1.3 m panel with ' + rowsDead.length + ' rows is rejected by the legibility asserts (' + f + ' failing)', f > 0, f);
      const kit0 = W.H.structure.gateKit; let g = 0;
      for (const x of W.O.panelControls.stations().filter((q) => /^station\.gate_/.test(q.id))) if (plateOverlaps({ y: 4.9, hw: x.hw }, kit0)) g++;
      ck('RC-S6 mutant: a cabinet at the old lateral position 4.9 m is reported as overlapping the dP gauge disc (' + g + ' of 24)', g === 2 * W.H.C.GATE_TAGS.length, g);
    }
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
  const view = (w) => JSON.parse(ev(w, `JSON.stringify((() => { const r = H.ops.world.gateRelease(0); return { cycles: r.cycles, state: r.state, hold: Math.round(r.holdLeft), pos: +H.ops.atmo.boundary('bnd.gate_a1_door_1').position.toFixed(2) }; })())`));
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
// Note: E-026 realistic release semantics, simulation only (the plant is the authority; no walking). mutant: null | 'press-cost' | 'abort' | 'travel-free', each a source copy of the js directory with one edit.
//   - the charge is spent by battery-driven leaf travel (a full open plus close on the battery is exactly 1 of 3 cycles);
//   - a press that moves nothing (leaf already open, gate healthy and powered) costs nothing; a press during a hold re-arms it for free;
//   - a running hold cannot be aborted by a close request or mode closed.
// Attention: anchor text of the panel guard in 20-structure.js (after the F-OPS-4 repair the line reads without it); the mutant puts it back.
const PANEL_GUARD = ['20-structure.js', "if (A && typeof A.boundary === 'function') {\n      try {\n        const b = A.boundary('bnd.gate_'", "if (leaves === 'CLOSED' && A && typeof A.boundary === 'function') {\n      try {\n        const b = A.boundary('bnd.gate_'"];
const MUTANTS = {
  // Attention: the weak version charges a third at every press, moving or not.
  'press-cost': [['    if (!held) g.n++;', '    g.n++; g.ch = Math.max(0, g.ch - 1 / REL.cycles);']],
  // Attention: the weak version lets mode closed end a running hold.
  abort: [['if (gr.hold > ops.clock.t) { target = 1; batt = true; }', "if (gr.hold > ops.clock.t && s.mode !== 'closed') { target = 1; batt = true; }"]],
  // Attention: the weak version drives the leaf from the battery for free.
  'travel-free': [['gr.ch = Math.max(0, gr.ch - relTravelCost(Math.abs(to - s.pos)));', '/* mutant: no charge */']],
  // Attention: the weak version takes the fresh hold time (-1) for a running hold while the clock is still negative (opening pre-roll).
  'hold-at-boot': [['const relHeld = (g, t) => !!g.cyc && g.hold > t;', 'const relHeld = (g, t) => g.hold > t;'], ['hold: -1e9, cyc: false', 'hold: -1, cyc: false']],
};
async function releaseSemantics(ck, mutant) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
  const { createSimulation } = require('./simulation.cjs');
  let directory, tmp = null;
  if (mutant) {
    const src = path.join(__dirname, '../../public/endurance/js');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-mutant-' + mutant + '-'));
    fs.cpSync(src, tmp, { recursive: true });
    const f = path.join(tmp, '83-ops-plant.js');
    let text = fs.readFileSync(f, 'utf8');
    for (const [from, to] of MUTANTS[mutant]) {
      if (text.split(from).length !== 2) throw new Error('mutant ' + mutant + ': anchor text not found exactly once in 83-ops-plant.js: ' + from);
      text = text.replace(from, () => to);
    }
    fs.writeFileSync(f, text);
    directory = tmp;
  }
  const w = createSimulation({ seed: 731, search: '?newrun=1', directory });
  const ev = (src) => JSON.parse(vm.runInContext('JSON.stringify((() => { ' + src + ' })())', w.sandbox));
  const press = (id) => ev(`const P = H.ops.panelControls; P.operate(${JSON.stringify(id)}, 'lift', { by: 'player' }); const e = P.operate(${JSON.stringify(id)}, undefined, { by: 'player' }); const d = e && e.delivered && e.delivered[0]; return { status: e && e.status, res: d && d.result, err: d && d.error };`);
  const view = (gi) => ev(`const r = H.ops.world.gateRelease(${gi}), b = H.ops.atmo.boundary(r.leaf); return { charge: r.charge, cycles: r.cycles, state: r.state, hold: r.holdLeft, pos: b.position, powered: b.powered, uses: r.uses };`);
  const set = (src) => ev(src);
  try {
    await w.init();
    const tag = (gi) => ev(`return H.C.GATE_TAGS[${gi}];`), id = (gi, f) => 'bnd.gate_' + tag(gi) + '.release_' + f + '_button';
    // 0. Opening pre-roll: the world clock is negative; a first press is a fresh release, never a "restarted" hold.
    await w.jump(5);
    const b0 = view(2), pb = press(id(2, 'a')); await w.jump(2); const b1 = view(2);
    ck('E-026 first press while the clock is still negative (pre-roll): a fresh release (no hold before the press), hold running ~120 s', b0.hold === 0 && b0.state === 'ready' && !pb.err && /leaf released/.test(pb.res || '') && b1.hold > 100 && b1.hold <= 120, { b0, pb, b1 });
    await w.jump(301);
    // 1. Healthy powered gate A3: the circuit drives the leaf, the battery pays nothing.
    const a3 = view(2);
    const p1 = press(id(2, 'a')); await w.jump(3); const m1 = view(2);
    ck('E-026 healthy powered gate: press accepted, leaf opens on the circuit, battery untouched', !p1.err && /released/.test(p1.res || '') && m1.pos > 0.95 && m1.charge === a3.charge && m1.cycles === 3, { p1, a3, m1 });
    await w.jump(125); const m2 = view(2);
    ck('E-026 healthy powered gate: leaf shut again after the hold, still 3 of 3 cycles, charge unchanged', m2.pos < 0.05 && m2.cycles === 3 && m2.charge === a3.charge && m2.state === 'ready', m2);
    // 2. Leaf already open (mode open): the press moves nothing and costs nothing.
    set(`const T = H.ops.term.list().find((t) => (t.caps || []).includes('boundaries')).id; H.ops.dispatch.set('bnd.gate_' + H.C.GATE_TAGS[2] + '_door_1', 'mode', 'open', { terminal: T }); return 0;`);
    await w.jump(8); const o0 = view(2);
    const p2 = press(id(2, 'b')); await w.jump(2); const o1 = view(2);
    ck('E-026 leaf already open: press accepted as "already open", no movement, no charge spent', o0.pos > 0.98 && !p2.err && /already open/.test(p2.res || '') && o1.charge === o0.charge && o1.cycles === 3, { o0, p2, o1 });
    set(`const T = H.ops.term.list().find((t) => (t.caps || []).includes('boundaries')).id; H.ops.dispatch.set('bnd.gate_' + H.C.GATE_TAGS[2] + '_door_1', 'mode', 'auto', { terminal: T }); return 0;`);
    await w.jump(130);
    // 3. Dead circuit on the Sector 1 cell: battery drives every move.
    set(`const O = H.ops, cb = O.power.circuit(O.power.circuitOf('bnd.gate_a1_door_1')).feeder; O.dispatch.call(cb, 'open', {}, { terminal: 'term.power.prog' }); return 0;`);
    await w.jump(30);
    const d0 = view(0);
    ck('E-026 dead circuit: leaf A1 shut, unpowered, battery full', d0.powered === false && d0.pos < 0.05 && d0.cycles === 3 && d0.charge === 100, d0);
    const q1 = press(id(0, 'b')); await w.jump(3); const d1 = view(0);
    const open = 100 / 3 / 2;
    ck('E-026 dead circuit: the opening on the battery cost half a cycle (' + open.toFixed(2) + ' %), 2 of 3 cycles shown, hold running', !q1.err && d1.pos > 0.95 && Math.abs((d0.charge - d1.charge) - open) < 0.2 && d1.cycles === 2 && d1.hold > 100, { q1, d0, d1 });
    await w.jump(27); const hb = view(0);
    const q2 = press(id(0, 'a')); const hc = view(0);
    ck('E-026 press during the hold re-arms it for free (charge identical, hold back to ~120 s, "hold restarted")', !q2.err && /restarted/.test(q2.res || '') && hc.charge === hb.charge && hc.hold > hb.hold + 20 && hc.hold <= 120.01, { q2, hb, hc });
    // 4. A running hold is not abortable: mode closed, request closed.
    set(`const O = H.ops, T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id, leaf = 'bnd.gate_a1_door_1'; O.dispatch.set(leaf, 'mode', 'closed', { terminal: T }); const s = O.plant.S.bnd[leaf]; s.mode = 'closed'; s.req = 0; return 0;`);
    await w.jump(60); const hd = view(0);
    ck('E-026 running hold not abortable: mode closed and request closed for 60 s, leaf still open, state released', hd.pos > 0.98 && hd.state === 'released' && hd.hold > 30, hd);
    await w.jump(Math.ceil(hd.hold) + 10); const he = view(0);
    ck('E-026 after the hold: leaf closed on the battery; one full cycle cost exactly 1 of 3 (charge 66.67 %, cycles 2), not released', he.pos < 0.05 && he.state !== 'released' && Math.abs(he.charge - 100 * 2 / 3) < 0.3 && he.cycles === 2, he);
    set(`const O = H.ops, T = O.term.list().find((t) => (t.caps || []).includes('boundaries')).id; O.dispatch.set('bnd.gate_a1_door_1', 'mode', 'auto', { terminal: T }); return 0;`);
    // 5. Depleted battery: refused only when the battery would have to move a shut leaf.
    for (let k = 0; k < 2; k++) { press(id(0, 'a')); await w.jump(125); }
    const dz = view(0), qz = press(id(0, 'a'));
    ck('E-026 three cycles used: 0 cycles, depleted, the next press on the shut leaf refused E-BND-0410', dz.cycles === 0 && dz.state === 'depleted' && qz.err === 'E-BND-0410', { dz, qz });
    // FIXTURE: leaf forced open on the dead circuit with an empty battery: nothing to move, so the press is accepted and costs nothing.
    set(`const s = H.ops.plant.S.bnd['bnd.gate_a1_door_1']; s.pos = 1; s.req = 1; return 0;`);
    const qo = press(id(0, 'b')); const dq = view(0);
    ck('E-026 depleted battery, leaf already open (FIXTURE): press accepted without a battery, no charge', !qo.err && /already open/.test(qo.res || '') && dq.charge === dz.charge, { qo, dq });
  } finally { w.close(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function runRelease(want) {
  log('\n=== RELEASE (C-032, A56, H13) ===');
  // Note: the word `semantics` runs the E-026 part alone (about 1 min) for quick iteration; plain `release` runs everything.
  const only = want.includes('semantics');
  if (!only) { await releaseEnclosed(check, null, false); await releaseRefusals(check); await releasePersist(check); }
  await releaseSemantics(check, null);
  if (want.includes('mutants')) {
    for (const m of Object.keys(MUTANTS)) {
      let fails = 0; const local = (name, ok, detail) => { if (!ok) fails++; log('  [mutant ' + m + '] ' + (ok ? 'pass ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 160))); };
      log('\n--- MUTANT ' + m + ' (E-026 semantics) ---');
      await releaseSemantics(local, m);
      check('mutation proof: E-026 mutant "' + m + '" is caught by the semantics checks (' + fails + ' failing checks)', fails > 0, fails);
    }
    if (!only) for (const m of ['handler', 'powered', 'panel-guard']) {
      let fails = 0; const local = (name, ok, detail) => { if (!ok) fails++; log('  [mutant ' + m + '] ' + (ok ? 'pass ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 160))); };
      log('\n--- MUTANT ' + m + ' (first enclosed-cell case only) ---');
      await releaseEnclosed(local, m, true);
      check('mutation proof: mutant "' + m + '" is caught by the enclosed-cell fixture (' + fails + ' failing checks)', fails > 0, fails);
    }
  }
}

return runRelease;
};
