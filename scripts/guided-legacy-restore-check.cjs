#!/usr/bin/env node
'use strict';
// Note: C-025/C-031/C-033/C-034 (RC16-save-1..4): a save made before the belt and level-lift programs existed restores through the REAL restore path with those programs reinstalled.
// Evidence class: Simulation verified (Node, candidate worker files via scripts/lib/simulation.cjs; save written by the world, stripped, restored by the worker boot).
// Run: node scripts/guided-legacy-restore-check.cjs               (suite on the candidate files)
//      node scripts/guided-legacy-restore-check.cjs --mutant=NAME (suite on a copy with one deliberate edit; exit 1 = killed, prints MUTANT-KILLED)
//      NAME: noreinstall | overwrite | latelost | nocarry
// Note: the strip list is generic: every program the current build installs by itself and an older save may lack (belt_*, level-lift lift_*), and a class pass that strips ALL installation-record programs.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');

const SRC = path.resolve(__dirname, '../public/endurance/js');
const KEY = 'endurance.run.v1';
const NEW_ID = /^belt_|^lift_(dispatch|doors|motion)_level_|^lift_level_/;
// Note: each mutant is one deliberate edit that a weak fix would contain; the suite must fail on it.
const MUTANTS = {
  noreinstall: ['82-ops-lang.js', 'if (!(d.v >= 2)) migratePre12(boot);', 'if (!(d.v >= 2)) migratePre12(boot); P.reinstallMissing = () => {};'],
  overwrite: ['82-ops-lang.js', 'if (skipExisting && progs.has(id))', 'if (false && progs.has(id))'],
  nocarry: ['82-ops-lang.js', 'if (bp && bp.late && p.late === undefined) p.late = true;', ''],
  latelost: ['89a-ops-belts.js', 'rev: 1, by, late: true, text', 'rev: 1, by, late: false, text'],
};

let failed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { failed++; console.log('FAIL ' + name + (detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 1500))); } else console.log('ok   ' + name);
};

function mutantDir(name) {
  const [file, from, to] = MUTANTS[name];
  const dir = fs.mkdtempSync(path.join(process.env.LEGACY_CHECK_TMP || os.tmpdir(), 'legacy-mutant-'));
  for (const f of fs.readdirSync(SRC)) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
  const p = path.join(dir, file), s = fs.readFileSync(p, 'utf8');
  if (!s.includes(from)) throw new Error('mutant anchor missing in ' + file + ': ' + from.slice(0, 60));
  fs.writeFileSync(p, s.replace(from, to));
  return dir;
}

const open = (dir, o) => {
  const w = createSimulation(Object.assign({ seed: 731, directory: dir }, o));
  w.ev = (code) => vm.runInContext(code, w.sandbox);
  w.J = (code) => JSON.parse(w.ev('JSON.stringify(' + code + ')'));
  return w;
};
const PROGS = 'H.ops.prog.list().filter((p) => p.activeRev !== null).map((p) => p.id).sort()';

async function suite(dir, mutant) {
  // ---- 1. fresh world: save made by the current build, plus one player revision on a belt controller
  let storage, fresh, firstBelt;
  const w1 = open(dir, { search: '?newrun=1' });
  try {
    await w1.init();
    await w1.jump(301);
    fresh = w1.J(PROGS);
    firstBelt = w1.J('H.opsBelts.units[0].row.n');
    const r = w1.ev(`JSON.stringify(H.ops.prog.install({ id: 'belt_control_${firstBelt}', name: 'belt_control_${firstBelt}', host: 'ctl.transport', subsystem: 'transport', rev: 99, by: 'player', text: H.opsBelts.controllerSrc(H.opsBelts.units[0]) }).ok)`);
    ok('fixture: a player revision (r99) installed on a belt controller', r === 'true', r);
    await w1.command('save.now', ['legacy']);
    storage = w1.storage();
  } finally { w1.close(); }
  ok('fixture: fresh world has belt and level-lift programs', fresh.filter((i) => /^belt_/.test(i)).length >= 150 && fresh.filter((i) => /^lift_.*level/.test(i)).length >= 10, { n: fresh.length });

  // ---- 2. strip what an older build never wrote, restore through the real boot path
  const strip = (pred) => {
    const old = JSON.parse(storage[KEY]), P = old.ops.parts;
    const drop = new Set(P.lang.programs.filter(pred).map((p) => p.id));
    P.lang.programs = P.lang.programs.filter((p) => !drop.has(p.id));
    P.lang.runs = P.lang.runs.filter((r) => !drop.has(r.program));
    delete P.belts;
    return { st: Object.assign({}, storage, { [KEY]: JSON.stringify(old) }), n: drop.size, old };
  };
  const legacy = strip((p) => NEW_ID.test(p.id) && p.id !== 'belt_control_' + firstBelt);
  ok('fixture: the stripped save lacks the new programs (belts, level lifts)', legacy.n >= 150, legacy.n);
  const full = strip(() => false);
  const probe = async (w) => {
    const res = {};
    res.state = await w.serialize();
    const prog = w.J(PROGS);
    res.missing = fresh.filter((x) => !prog.includes(x));
    res.r99 = w.ev(`(() => { const p = H.ops.prog.get('belt_control_${firstBelt}'); return p && p.active && p.active.rev; })()`);
    // belts: the unit under the player starts through its installed controller
    const R = 1675, y = w.J(`H.opsBelts.units[0].row.y`), mid = w.J(`H.opsBelts.units[0].row.mid`);
    await w.send('player', { value: { pos: [R * Math.cos(mid / R), y, R * Math.sin(mid / R)], zone: 1 } });
    await w.jump(40);
    res.beltV = w.J('H.opsBelts.units[0].m.v');
    // lifts: a call reaches the level and the car travels
    res.call = w.ev(`JSON.stringify((() => { const x = H.ops.dispatch.call('transport.level_medical', 'call', { stop: 'transport.level_medical.stops.level' }, { local: 'probe', host: 'ctl.transport' }); return x && x.ok; })())`);
    let xmax = w.J(`H.opsBind.lift.get('level_medical').m.x`);
    for (let i = 0; i < 40; i++) { await w.jump(1); xmax = Math.max(xmax, w.J(`H.opsBind.lift.get('level_medical').m.x`)); }
    res.xmax = xmax;
    res.pending = w.J('H.opsBind.pending.length');
    return res;
  };
  const restore = async (st) => { const w = open(dir, { storage: st, search: '' }); try { await w.init(); await w.jump(5); return await probe(w); } finally { w.close(); } };
  const L = await restore(legacy.st);
  const F = await restore(full.st);
  // Note: a Thread 015 save holds the belt programs without the late flag; the boot program's flag carries over on restore.
  const t15 = strip(() => false); { const o = JSON.parse(t15.st[KEY]); for (const p of o.ops.parts.lang.programs) delete p.late; t15.st[KEY] = JSON.stringify(o); }
  const T15 = await restore(t15.st);

  // ---- 3. assertions
  ok('RC16-save-1/2: after restore no program of the fresh world is missing', L.missing.length === 0, L.missing.slice(0, 8));
  ok('restored legacy world installs only the missing programs: the player revision r99 survives', L.r99 === 99, L.r99);
  ok('RC16-save-1: belt unit starts through its reinstalled controller (AUTO, player present)', L.beltV > 1, L.beltV);
  ok('RC16-save-2: a level-lift call is accepted and the car travels (x > 1 m)', L.call === 'true' && L.xmax > 1, { call: L.call, xmax: L.xmax });
  ok('RC16-save-2: the call is served (no pending call left)', L.pending === 0, L.pending);
  ok('control: the unstripped current-format save behaves the same (belt starts, car travels)', F.beltV > 1 && F.xmax > 1 && F.missing.length === 0, { v: F.beltV, x: F.xmax, m: F.missing.length });
  // Note: RC16-regress-1: a reinstalled belt program sorts behind the original controllers (late), as on a fresh start.
  const lateOf = (r) => { const st = typeof r.state === 'string' ? JSON.parse(r.state) : r.state; const lang = parts(st).lang; return lang.programs.filter((p) => /^belt_control_/.test(p.id) && p.id !== 'belt_control_' + firstBelt).map((p) => p.late === true); };
  // Note: same-seed baseline: the restored legacy world equals the restored current world in the plant parts (belts idle, lifts only differ by the programs themselves).
  const parts = (s) => (s && s.ops && s.ops.parts) || (s && s.parts) || s || {};
  const dump = (r) => { const s = typeof r.state === 'string' ? JSON.parse(r.state) : r.state; return s; };
  const a = dump(L), b = dump(F);
  const pa = parts(a), pb = parts(b);
  const lt = lateOf(L);
  ok('RC16-regress-1: every reinstalled belt controller is late (sorts behind the original controllers)', lt.length >= 30 && lt.every(Boolean), { n: lt.length });
  const lt15 = lateOf(T15);
  ok('RC16-regress-1: belt programs of a save without the late flag sort late again after restore', lt15.length >= 30 && lt15.every(Boolean), { n: lt15.length });
  const skip = new Set(['lang', 'belts', 'lifts', 'tablet']);
  const diff = Object.keys(pb).filter((k) => !skip.has(k) && JSON.stringify(pa[k]) !== JSON.stringify(pb[k]));
  ok('same-seed baseline: every plant part other than lang/belts/lifts is identical to the unstripped restore', Object.keys(pb).length > 5 && diff.length === 0, { parts: Object.keys(pb).length, diff, first: diff.map((k) => { const x = JSON.stringify(pa[k]), y = JSON.stringify(pb[k]); let i = 0; while (x[i] === y[i]) i++; return k + ': ' + x.slice(Math.max(0, i - 60), i + 80) + ' | ' + y.slice(Math.max(0, i - 60), i + 80); }) });

  // ---- 4. class pass: strip EVERY program an installer wrote (installation record, not player revisions) and restore
  {
    const all = strip((p) => p.installed && p.revisions && p.revisions.length === 1 && /^installation record/.test(p.revisions[0].by || ''));
    const A = await restore(all.st);
    ok('class pass: with every installation-record program stripped the program set is the fresh world\'s (a new installer that is not re-run on restore fails here)', A.missing.length === 0, { stripped: all.n, missing: A.missing.length, sample: A.missing.slice(0, 10), prefixes: [...new Set(A.missing.map((x) => x.replace(/[._].*/, '')))] });
  }
  return failed;
}

(async () => {
  const arg = process.argv.find((a) => a.startsWith('--mutant='));
  const name = arg && arg.slice('--mutant='.length);
  let dir = SRC;
  if (name) { if (!MUTANTS[name]) { console.error('unknown mutant ' + name); process.exit(2); } dir = mutantDir(name); }
  try {
    await suite(dir, name);
  } catch (e) { failed++; console.log('FAIL run ' + String(e && e.stack || e).slice(0, 400)); }
  if (dir !== SRC) fs.rmSync(dir, { recursive: true, force: true });
  if (name) { console.log(failed ? 'MUTANT-KILLED ' + name : 'MUTANT-SURVIVED ' + name); }
  else console.log(failed ? 'FAIL legacy-restore: ' + failed + ' failure(s)' : 'ALL PASS legacy-restore');
  process.exit(failed ? 1 : 0);
})();
