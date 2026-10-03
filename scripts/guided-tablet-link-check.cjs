#!/usr/bin/env node
'use strict';
// Note: Thread 020 ui repairs on the full headless ship (no browser): RC19-rc-4/V-065 the tablet links to a terminal WITHOUT an injected list; V-007/V-060 landing call prompt needs a forward cone.
// Note: usage: node scripts/guided-tablet-link-check.cjs [--mutate=NAME | --mutate=__list__]; a mutant patches a product source in the loader and must exit 1 with MUTANT-KILLED.
const assert = require('node:assert/strict');
const { loadShip, DEFAULT_MODULES } = require('./lib/ship-headless.cjs');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');

const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const MUTANTS = {
  // Note: deadaccessor = the Thread 019 read of OPS.consoles.terminals, which does not exist.
  deadaccessor: ['95a-ops-tablet.js', 'T.terminals = () => (OPS.ui && OPS.ui.terminals ? safe(() => OPS.ui.terminals(), []) : []) || [];', 'T.terminals = () => (OPS.consoles && OPS.consoles.terminals ? safe(() => OPS.consoles.terminals(), []) : []) || [];'],
  tinyrange: ['95a-ops-tablet.js', 'const LINK_RANGE = 6;', 'const LINK_RANGE = 1;'],
  nocone: ['61-level-lifts.js', 'if (!H.interact.faces(eye, f, d)) continue;', ''],
  widecone: ['00-namespace.js', 'faces(eye, f, p, min = 0.3) {', 'faces(eye, f, p, min = -1.1) {'],
  nocall: ['61-level-lifts.js', 'test: (eye, f) => callTest(eye, f),', 'test: () => callTest(),'],
};
let patchErr = null, patched = false;
function patch(f, src) {
  const m = MUTANT && MUTANTS[MUTANT];
  if (!m || f !== m[0]) return src;
  try { const out = replaceOnce(src, m[1], m[2], f); patched = true; return out; } catch (e) { patchErr = e; throw e; }
}

const EYE = 1.65;
async function main() {
  let H;
  try { ({ H } = await loadShip({ log: () => {}, patch, modules: DEFAULT_MODULES.concat(['level-lifts']) })); } catch (e) { throw patchErr || e; }
  if (patchErr) throw patchErr;
  if (MUTANT && !patched) throw new Error('mutant ' + MUTANT + ': target file was never loaded');
  const O = H.ops, T = O.tablet, PC = O.panelControls, notes = [];
  const up = (p) => H.geo.up(p);
  const at = (p, h) => { const u = up(p); return [p[0] + u[0] * h, p[1] + u[1] * h, p[2] + u[2] * h]; };

  // Note: part A, RC19-rc-4: every placed terminal is found by T.link(eye) with NO injected list, standing at its stand point.
  const terms = O.ui.terminals().filter((t) => t.stand);
  assert.ok(terms.length >= 25, 'many terminals with a placed stand point: ' + terms.length);
  const miss = [];
  for (const t of terms) { const r = T.link(at(t.stand, EYE)); if (!r || r.id !== t.id) miss.push(t.id + ' -> ' + (r ? r.id : 'null')); }
  assert.equal(miss.length, 0, 'the tablet links to the terminal it stands at, from the registry alone (' + miss.length + ' of ' + terms.length + ' missed): ' + miss.slice(0, 4).join(', '));
  notes.push('link: ' + terms.length + ' of ' + terms.length + ' stands link to their own terminal without an injected list');
  assert.equal(T.terminals().length, O.ui.terminals().length, 'T.terminals() is the one terminal registry');
  // Note: the default list is the registry, so no placed terminal in the ship is unreachable by the tablet in principle (range and room are the only limits).
  const far = at(terms[0].stand, 400);
  assert.equal(T.link(far), null, 'far from every terminal there is no link');

  // Note: part B, Near me at every stand follows the shared reach rule (distance and front side) for the placed cabinets; some stand reaches a cabinet, the Ops console may reach none.
  const ops = terms.find((t) => t.id === 'term.ops.main');
  assert.ok(ops, 'the Operations console is placed');
  let withNear = 0;
  for (const t of terms) {
    const eye = at(t.stand, EYE);
    const model = T.stationRecords().filter((s) => T.reachLocal(eye, s.id, s).ok).map((s) => s.id).sort();
    const rule = T.stationRecords().filter((s) => s.pos && PC.reachDist(eye, s) && PC.reachSide(eye, s, s.pos)).map((s) => s.id).sort();
    for (const id of model) assert.ok(rule.includes(id), 'near-me station ' + id + ' at ' + t.id + ' passes the shared distance and side rules');
    if (model.length) withNear++;
    if (t === ops) notes.push('near me at term.ops.main: ' + model.length + ' station(s) inside the 2 m envelope');
  }
  assert.ok(withNear >= 3, 'at least three terminal stands have a cabinet inside the reach envelope: ' + withNear);

  // Note: part C, V-007/V-060: the landing call prompt needs the door inside the forward cone.
  const call = H.interact.list.find((d) => d.id === 'level-lift-call');
  assert.ok(call, 'the level-lift call interaction is registered');
  const cars = H.levelLifts.cars, R = H.C.R_FLOOR, saved = H.player.pos.slice();
  let tested = 0;
  const bad = [];
  try {
    for (const q of cars) {
      for (const end of ['deck', 'level']) {
        const rho = end === 'deck' ? R : q.sh.rhoLevel, th = q.doorTheta - 2 / rho;
        const foot = H.geo.cyl(th, q.sh.yc, rho);
        H.player.pos[0] = foot[0]; H.player.pos[1] = foot[1]; H.player.pos[2] = foot[2];
        if (!call.test()) continue; // Note: not offered here at all (docked at this landing, other state): nothing to aim at
        const eye = at(foot, EYE), door = H.geo.cyl(q.doorTheta, q.sh.yc, rho - 1.1);
        const f = [door[0] - eye[0], door[1] - eye[1], door[2] - eye[2]], l = Math.hypot(f[0], f[1], f[2]);
        const fwd = f.map((x) => x / l), back = fwd.map((x) => -x);
        // Note: a sideways direction: perpendicular to the look direction and to up.
        const u = up(foot), side0 = [fwd[1] * u[2] - fwd[2] * u[1], fwd[2] * u[0] - fwd[0] * u[2], fwd[0] * u[1] - fwd[1] * u[0]], sl = Math.hypot(side0[0], side0[1], side0[2]), side = side0.map((x) => x / sl);
        tested++;
        if (!call.test(eye, fwd)) bad.push(q.k + '/' + end + ': no prompt looking at the door');
        if (call.test(eye, back)) bad.push(q.k + '/' + end + ': prompt looking away from the door');
        if (call.test(eye, side)) bad.push(q.k + '/' + end + ': prompt looking sideways');
        if (call.test(eye, u.map((x) => -x))) bad.push(q.k + '/' + end + ': prompt looking at the floor');
      }
    }
  } finally { H.player.pos[0] = saved[0]; H.player.pos[1] = saved[1]; H.player.pos[2] = saved[2]; }
  assert.ok(tested >= 2, 'at least two landings offered the call prompt for the cone test: ' + tested);
  assert.equal(bad.length, 0, 'the call prompt follows the forward cone: ' + bad.slice(0, 4).join('; '));
  notes.push('cone: ' + tested + ' landing(s): prompt looking at the door, none looking away, sideways or down');
  assert.ok(H.interact.faces([0, 0, 0], [1, 0, 0], [5, 0, 0]) && !H.interact.faces([0, 0, 0], [1, 0, 0], [-5, 0, 0]) && !H.interact.faces([0, 0, 0], [1, 0, 0], [0, 5, 0]) && H.interact.faces([0, 0, 0], [1, 0, 0], [5, 3, 0]), 'H.interact.faces: ahead yes, behind no, 90 degrees no, 31 degrees yes');
  return notes;
}

if (MUTANT) {
  runMutant(MUTANT, Object.keys(MUTANTS), async () => {
    try { await main(); return { failed: 0, detail: 'every property still holds' }; } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: String(e.message).split('\n')[0] }; throw e; }
  });
} else {
  main().then((n) => { for (const x of n) console.log('note: ' + x); console.log('PASS tablet-link'); process.exit(0); }, (e) => { console.error(e && e.stack ? e.stack : e); console.log('FAIL tablet-link'); process.exit(1); });
}
