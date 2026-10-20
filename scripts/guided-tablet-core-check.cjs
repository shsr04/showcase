// Targeted C-034 / G19.3-6 model check (E-044, E-047/E-048): tablet binding edits under a registry-resolved programming terminal, P.retire, worker commands, Q chip (Node only).
// Usage: node scripts/guided-tablet-core-check.cjs [--mutate=NAME | --list-mutants]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const mu = require('./lib/mutate.cjs');
const REAL = path.join(__dirname, '../public/endurance/js');
const M = '95a-ops-tablet.js';
// Note: mutant = [file, from, to]; each must make the check exit 1 with MUTANT-KILLED.
const MUTANTS = {
  nullauth: [M, 'tag(RAWP.save(programId, text, a.terminal, ROUTE(c.control)), a)', 'tag(RAWP.save(programId, text, null, ROUTE(c.control)), a)'],
  nonprog: [M, "x.prog = x.cands.map((id) => OPS.term.get(id)).filter((t) => t && t.role === 'prog');", 'x.prog = x.cands.map((id) => OPS.term.get(id)).filter((t) => t);'],
  noreach: [M, 'T.save = (programId, text, ctx) => { const r = reached(ctx);', 'T.save = (programId, text, ctx) => { const r = { ok: true };'],
  nochain: [M, "x.create || T.bindingsOf(x.d.id).includes(x.programId) ? null", 'true ? null'],
  procedure: [M, 'x.create || T.isBinding(x.programId) ? null', 'true ? null'],
  savedispatch: [M, 'return a.ok ? tag(RAWP.save(programId, text, a.terminal, ROUTE(c.control)), a) : refuse(a);', 'const o = a.ok ? tag(RAWP.save(programId, text, a.terminal, ROUTE(c.control)), a) : refuse(a); if (o.ok) OPS.controls.press(c.control, { by: "tablet" }); return o;'],
  retirefires: [M, 'return a.ok ? tag(RAWP.retire(programId, a.terminal, ROUTE(c.control)), a) : refuse(a);', 'const o = a.ok ? tag(RAWP.retire(programId, a.terminal, ROUTE(c.control)), a) : refuse(a); OPS.controls.press(c.control, { by: "tablet" }); return o;'],
  reinstall: ['82-ops-lang.js', 'if (p.retired || !isFactory(p) ||', 'if (!isFactory(p) ||'],
  nocaller: ['82-ops-lang.js', 'if (callers.length) return { ok: false, check: \'caller\'', 'if (false) return { ok: false, check: \'caller\''],
  kitbypass: ['87a-ops-progui.js', 'const r = (X.save || termSave)(pg.id, text, t.id);', 'const r = OPS.consoles.save(pg.id, text, t.id);'],
  noalt: ['95-ops-controls.js', 'offer.alt = H.ops.tablet && H.ops.tablet.altOffer ? H.ops.tablet.altOffer(c.id) : null;', 'offer.alt = null;'],
  nowhitelist: ['sim-worker-runtime.js', "'saveVia', 'draftVia', 'createVia', 'retireVia']", "'draftVia', 'createVia', 'retireVia']"],
};
const arg = process.argv.find((a) => a.startsWith('--mutate='));
const mutate = arg ? arg.slice(9) : null;
if (process.argv.includes('--list-mutants')) { console.log(Object.keys(MUTANTS).join('\n')); process.exit(0); }

const CTL = 'comms.receiver_b.repair_button', BIND = 'bind.receiver_b_repair_button', TERM = 'term.robotics.prog';
const STALE = 'stores.locker_a.link_03', SPARE = 'stores.link_module_cl1_04';
const check = async (dir) => {
  const world = createSimulation({ seed: 731, directory: dir });
  try {
    await world.init();
    await world.jump(5);
    const H = world.sandbox.H, O = H.ops, T = O.tablet, P = O.prog;
    const seq = () => O.events.seq;
    // Note: placed fixture station in front of the eye; the worker does not place stations.
    const d = O.controls.get(CTL);
    T.stationRecords = () => [{ id: d.station, pos: [10.5, 0, 0], normal: [1, 0, 0], hw: 0.4 }];
    T.compartmentAt = () => 'atm.fixture';
    const near = { control: CTL, eye: [11, 0, 0] }, far = { control: CTL, eye: [40, 0, 0] };

    // 1. Authority resolves from the registry to the programming terminal, never null.
    const a = T.authority(CTL, BIND);
    assert.ok(a.ok && a.terminal === TERM, 'authority resolves to ' + TERM + ': ' + JSON.stringify(a));
    // 2. Reach: out of reach refuses before anything is sent; nothing changes.
    const text = P.get(BIND).active.text.split(STALE).join(SPARE), rev0 = P.get(BIND).active.rev, s0 = seq();
    const rf = T.save(BIND, text, far);
    assert.equal(rf.ok, false, 'out of reach: refused'); assert.equal(rf.check, 'distance'); assert.equal(P.get(BIND).active.rev, rev0, 'out of reach: nothing installed');
    // 3. Save in reach: installs with A as authority and the tablet as route; fires nothing.
    const runs0 = O.runs.list({}).length;
    const ok = T.save(BIND, text, near);
    assert.ok(ok.ok && ok.installed, 'tablet save installs: ' + JSON.stringify(ok).slice(0, 200));
    const g = P.get(BIND), rv = g.revisions[g.revisions.length - 1];
    assert.equal(rv.authority && rv.authority.terminal, TERM, 'revision authority is the programming terminal');
    assert.ok(rv.route && rv.route.via === 'tablet' && rv.route.control === CTL, 'revision route is the tablet at the control');
    assert.equal(seq(), s0, 'Save fires no event'); assert.equal(O.runs.list({}).length, runs0, 'Save starts no run');
    // 4. Authority rows: each refusal names its own check.
    const deny = (what, check, fn) => { const s = seq(); const r = fn(); assert.equal(r.ok, false, what + ': refused'); assert.equal(r.check, check, what + ': check ' + r.check + ' ' + r.reason); assert.ok(r.reason && r.reason.length > 5, what + ': reason'); assert.equal(seq(), s, what + ': fires nothing'); };
    const procId = g.bindings[0].target;
    deny('procedure', 'binding', () => T.saveVia(procId, P.get(procId).active.text, { control: CTL }));
    const other = P.list(TERM).find((p) => p.kind === 'binding' && p.id !== BIND);
    deny('other control binding', 'chain', () => T.saveVia(other.id, P.get(other.id).active.text, { control: CTL }));
    O.controls.add({ id: 'zz.ops.button', label: 'Fixture ops', kind: 'button', host: 'ctl.robotics', subsystem: 'robotics', progTerminal: 'term.ops.main', location: { area: 'Fixture', room: 'Fixture', pos: null } });
    deny('non-programming authority', 'role', () => T.createVia({ control: 'zz.ops.button' }));
    O.controls.add({ id: 'zz.none.button', label: 'Fixture none', kind: 'button', host: 'ctl.robotics', subsystem: 'robotics', progTerminal: 'term.nowhere', location: { area: 'Fixture', room: 'Fixture', pos: null } });
    deny('no registered terminal', 'role', () => T.createVia({ control: 'zz.none.button' }));
    const al0 = O.term.alive;
    O.term.alive = () => false;
    try { deny('authority dead', 'alive', () => T.saveVia(BIND, text, { control: CTL })); } finally { O.term.alive = al0; }
    // 5. Remove binding: ends the revision, keeps history, fires nothing; a fresh press reads no-receiver.
    const n0 = P.get(BIND).revisions.length, s1 = seq();
    const rm = T.retire(BIND, near);
    assert.ok(rm.ok, 'retire: ' + JSON.stringify(rm)); assert.equal(seq(), s1, 'Remove fires nothing');
    assert.equal(P.get(BIND).active, null, 'no active revision'); assert.equal(P.get(BIND).revisions.length, n0, 'history kept');
    const ev = O.controls.press(CTL, { by: 'player' }, { hold: false });
    assert.equal(ev.status, 'no-receiver', 'fresh press after Remove: no-receiver, got ' + ev.status);
    assert.ok(T.bindingsOf(CTL).includes(BIND), 'a removed binding stays reachable from its control (Restore)');
    deny('procedure still called', 'caller', () => P.retire(procId, TERM));
    // 6. Retired stays retired across save/reload; a tablet Save restores it.
    const ofac = P.get(other.id);
    assert.ok(ofac.revisions.every((r) => /^installation record/.test(r.by || '')), 'fixture: ' + other.id + ' is a factory binding');
    assert.ok(P.retire(other.id, TERM).ok, 'core retire of a factory binding');
    await world.command('save.now', ['tablet-core']);
    const again = createSimulation({ seed: 731, directory: dir, storage: world.storage(), search: '' });
    try { await again.init(); assert.equal(again.sandbox.H.ops.prog.get(BIND).active, null, 'reload keeps the binding removed'); assert.equal(again.sandbox.H.ops.prog.get(other.id).active, null, 'reload does not reinstall a removed factory binding'); } finally { again.close(); }
    const back = T.save(BIND, text, near);
    assert.ok(back.ok && P.get(BIND).active, 'Save restores the removed binding');
    // 7. Worker command: whitelisted, re-checks, refusal changes nothing.
    let wr = null;
    try { wr = await world.command('tablet.saveVia', [BIND, text.split(SPARE).join(STALE), { control: CTL }]); } catch (e) { assert.fail('worker command tablet.saveVia refused: ' + (e && e.message)); }
    assert.ok(wr && wr.ok && wr.authority === TERM, 'worker saveVia runs under A: ' + JSON.stringify(wr).slice(0, 160));
    const wd = await world.command('tablet.saveVia', [procId, 'x', { control: CTL }]);
    assert.equal(wd.ok, false); assert.equal(wd.check, 'binding');
    // 8. Add binding: a valid derived name for every registered control; draft names the control; nothing installed.
    const bad = O.controls.list().map((c) => T.bindingName(c.id)).filter((nm) => !/^[a-z][a-z0-9_]{0,47}$/.test(nm));
    assert.equal(bad.length, 0, 'derived binding names are valid: ' + bad.slice(0, 3));
    const cr = T.create(near);
    assert.ok(cr.ok, 'create: ' + JSON.stringify(cr)); assert.equal(P.get(cr.id).active, null, 'nothing installed on create');
    assert.ok(new RegExp('ON\\s+' + CTL.replace(/\./g, '\\.') + '\\s').test(P.get(cr.id).draft.text), 'draft names the control');
    // 9. Terminal editor kit: a binding program is refused at the terminal with the tablet hint; the source has no direct console Save.
    const SRC = fs.readFileSync(path.join(dir, '87a-ops-progui.js'), 'utf8');
    assert.ok(/\(X\.save \|\| termSave\)\(pg\.id, text, t\.id\)/.test(SRC), 'the editor takes Save from its host kit');
    assert.match(T.editHint(BIND), /^Edit on Ops tablet \(Q\) at /);
    // 10. Q chip: the control offer carries the alt field derived from the record.
    H.app = Object.assign(H.app || {}, { started: true, paused: false, console: null, opening: false, newAttemptBusy: false });
    H.camera = Object.assign(H.camera || {}, { mode: 'walk' }); H.input = Object.assign(H.input || {}, { captured: false });
    const alt = T.altOffer(CTL);
    assert.ok(alt && alt.key === 'Q' && alt.text === 'EDIT BINDING', 'Q chip on a bound control: ' + JSON.stringify(alt));
    const CS = fs.readFileSync(path.join(dir, '95-ops-controls.js'), 'utf8');
    assert.ok(/offer\.alt = H\.ops\.tablet && H\.ops\.tablet\.altOffer \? H\.ops\.tablet\.altOffer\(c\.id\)/.test(CS), 'control offers carry the Q chip');
    const WS = fs.readFileSync(path.join(dir, 'sim-worker-runtime.js'), 'utf8');
    for (const c of ['saveVia', 'draftVia', 'createVia', 'retireVia']) assert.ok(WS.includes("'" + c + "'"), 'worker whitelists ' + c);
    console.log('PASS guided-tablet-core-check');
  } finally { world.close(); }
};
if (mutate) {
  const m = MUTANTS[mutate];
  mu.runMutant(mutate, Object.keys(MUTANTS), async () => { await mu.withMutantDir({ edits: [m], prefix: 'tabletcore-mutant' }, check); return { failed: 0, detail: 'tablet core check passed' }; });
} else check(REAL).catch((e) => { console.error('FAIL guided-tablet-core-check: ' + (e && e.stack || e)); process.exit(1); });
