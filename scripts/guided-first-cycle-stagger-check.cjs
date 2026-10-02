#!/usr/bin/env node
'use strict';
// Note: C-001 AC3 fast guard (F-1 of thread 015): added equipment must not move the sample times of existing equipment; Node vm, no browser.
// Note: root cause of F-1: ctlTick staggers the first cycle of a controller by its id-sorted rank, so 36 belt controllers moved every later controller by 36 ticks (9 s) and the door samples read by boundary_control.
// Note: checks: 1 all /samples/*/t leaves of the tree at t2 are present and equal the committed 98bc6f1 reference; 2 the belt sense reading its downstream gate leaves every sample time unchanged; 3 a late-installed controller (any id) shifts nothing, an ordinary one does; 4 idle belts add no load (bus kW and shed demand present and equal to the reference).
// Note: 5 mutants, each must fail its named checks with the expected message (a crash or stale anchor is FAIL).
// Usage: node scripts/guided-first-cycle-stagger-check.cjs [--no-mutants | --mutants-only]
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { withMutantDir } = require('./lib/mutate.cjs');

const SRC = path.join(__dirname, '../public/endurance/js');
const REF_FILE = path.join(__dirname, 'guided-opening-baseline.json.gz');
const SEED = 731;

// Note: worker mode: one world to t2, prints {sample key: t} as JSON.
const PROBE = 'CONTROLLER aaa_probe\n\nRATE 1 Hz\n\nSTEPS\n  010  LOG "probe"\nEND';
async function collect(dir, mode) {
  const { createSimulation } = require('./lib/simulation.cjs');
  const w = createSimulation({ seed: SEED, search: '?newrun=1', directory: dir });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init();
    // Note: blind belts: no unit has a downstream gate, so the belt sense reads no gate at all.
    if (mode === 'blind') ev('for (const U of H.opsBelts.units) U.row = Object.assign({}, U.row, { gateDown: null })');
    if (mode === 'late' || mode === 'plain-extra') ev(`H.ops.prog.install({ id: 'aaa_probe', name: 'aaa_probe', host: 'ctl.lifesupport', subsystem: 'boundaries', text: ${JSON.stringify(PROBE)}, late: ${mode === 'late'} })`);
    await w.jump(301);
    const snap = await w.serialize();
    const out = {};
    for (const [k, v] of Object.entries(snap.parts.plant.samples)) out[k] = v && v.t;
    // Note: load leaves ride along under a '#' prefix: bus kW and the shed-priority demand sample.
    for (const [k, v] of Object.entries(snap.parts.plant.power.bus)) out['#/parts/plant/power/bus/' + k + '/kW'] = v.kW;
    const dp = snap.parts.plant.samples['power.load_shed.demand_p4'];
    out['#/parts/plant/samples/power.load_shed.demand_p4/v/v'] = dp && dp.v && dp.v.v;
    return out;
  } finally { w.close(); }
}

// Note: rm16-T3 every worker has a timeout and is killed with the launcher; a hung child is never orphaned.
const WORKER_TIMEOUT_MS = Math.max(5000, Math.min(120000, process.env.GUIDED_DEADLINE_S ? (+process.env.GUIDED_DEADLINE_S) * 1000 : 120000));
const children = new Set();
const killChildren = () => { for (const c of children) { try { c.kill('SIGKILL'); } catch (e) { /* Note: already gone. */ } } children.clear(); };
process.on('exit', killChildren);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => { killChildren(); process.exit(code); });
function runWorker(dir, mode) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [__filename, '--worker=' + mode, '--dir=' + dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    children.add(p);
    let buf = '', done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); children.delete(p); fn(v); };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* Note: already gone. */ } end(reject, new Error('worker ' + mode + ' timed out after ' + WORKER_TIMEOUT_MS / 1000 + ' s')); }, WORKER_TIMEOUT_MS);
    p.stdout.on('data', (d) => { buf += d; });
    p.on('error', (e) => end(reject, new Error('worker ' + mode + ' spawn failed: ' + e.message)));
    p.on('close', (c) => { try { end(resolve, JSON.parse(buf.slice(buf.lastIndexOf('\n@@') + 3))); } catch (e) { end(reject, new Error('worker ' + mode + ' exit ' + c + ': ' + buf.slice(-200))); } });
  });
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const diff = (a, b) => Object.keys(a).filter((k) => k[0] !== '#').filter((k) => !(k in b) || a[k] !== b[k]).map((k) => k + ' ' + a[k] + ' -> ' + b[k]);

// Note: evaluates the three checks for one source tree; returns [[name, ok, detail]].
async function evaluate(dir, only) {
  const res = [];
  const want = (n) => !only || only.includes(n);
  const [base, blind, late, early] = await Promise.all([
    runWorker(dir, 'plain'),
    want(2) ? runWorker(dir, 'blind') : null,
    want(3) ? runWorker(dir, 'late') : null,
    want(3) ? runWorker(dir, 'plain-extra') : null,
  ]);
  if (want(1) || want(4)) {
    const doc = JSON.parse(zlib.gunzipSync(fs.readFileSync(REF_FILE)).toString());
    const st = doc.stages.t2, ref = {};
    st.paths.forEach((p, i) => { const m = /^\/parts\/plant\/samples\/(.+)\/t$/.exec(p); if (m) ref[m[1]] = st.values[i]; });
    const refLoad = {};
    st.paths.forEach((p, i) => { if (/^\/parts\/plant\/power\/bus\/[^/]+\/kW$/.test(p) || /^\/parts\/plant\/samples\/power\.load_shed\.demand_p4\/v\/v$/.test(p)) refLoad['#' + p] = st.values[i]; });
    // Note: rm16-X3 a load value missing from the tree (or not a number) is a failure, never a skipped comparison.
    const badLoad = Object.keys(refLoad).filter((k) => !isNum(refLoad[k]) || !isNum(base[k]) || Math.abs(refLoad[k] - base[k]) > 1e-9).map((k) => k + ' ' + refLoad[k] + ' -> ' + (isNum(base[k]) ? base[k] : 'MISSING'));
    res.push(['idle belts add no load: bus kW and shed demand present and equal to the reference (' + Object.keys(refLoad).length + ' leaves)', Object.keys(refLoad).length >= 7 && badLoad.length === 0, badLoad.slice(0, 4), 4]);
    const bad = Object.keys(ref).filter((k) => !(k in base) || ref[k] !== base[k]).map((k) => k + ' ' + ref[k] + ' -> ' + (k in base ? base[k] : 'MISSING'));
    res.push(['sample times of the tree are present and equal the 98bc6f1 reference (' + Object.keys(ref).length + ' leaves)', Object.keys(ref).length > 100 && bad.length === 0, bad.slice(0, 6).concat([bad.length + ' differ']), 1]);
  }
  if (want(2)) { const d = diff(base, blind); res.push(['belt sense reading its downstream gate leaves every sample time unchanged', d.length === 0, d.slice(0, 6).concat([d.length + ' differ']), 2]); }
  if (want(3)) {
    const dl = diff(base, late), de = diff(base, early);
    res.push(['a controller installed late shifts no sample time (any id)', dl.length === 0, dl.slice(0, 4).concat([dl.length + ' differ']), 3]);
    res.push(['sanity: an ordinary controller with an early id does shift them (the check can see the mechanism)', de.length > 0, de.length, 0]);
  }
  return res;
}

// Note: reasons name the property a mutant targets: a door sample time that moved (key, old t, new t), never the generic 'N differ' count line that every failure carries (rm17-Y8).
const SHIFT_POSITION = /\bbnd\.gate_\w+_door_\d+\.position -?[\d.]+ -> -?[\d.]+/;
const SHIFT_DOOR = /\bbnd\.gate_\w+_door_\d+\.\w+ -?[\d.]+ -> -?[\d.]+/;
// Note: each mutant names the checks (by number) that must fail, and a pattern the failing check's detail must match (rm16-M4: killed by the named reason, not by a broken simulation).
const MUTANTS = [
  ['belt sense refreshes a gate door sample (reads the leaf position)', '89a-ops-belts.js', 'b = O.atmo.boundary(row.gateDown); }', "b = O.atmo.boundary(row.gateDown); O.equip.get(row.gateDown).impl.read('position'); }", [2], SHIFT_POSITION],
  ['controller install ignores the late flag', '82-ops-lang.js', 'ctlProgs.sort((a, b) => ((a.late ? 1 : 0) - (b.late ? 1 : 0)) || (a.id < b.id ? -1 : 1));', 'ctlProgs.sort((a, b) => (a.id < b.id ? -1 : 1));', [1, 3], SHIFT_DOOR],
  ['belts install their controllers as ordinary ones', '89a-ops-belts.js', "by, late: true, text }); if (r && r.ok === false)", "by, late: false, text }); if (r && r.ok === false)", [1], SHIFT_DOOR],
  ['stopped belts keep a standby demand of 0.02 kW', '89a-ops-belts.js', 'U.kW * m.load : 0)', 'U.kW * m.load : 0.02)', [4], /bus\/\S+\/kW/],
  ['the shed demand sample is removed (X3: a removed load must fail, not be skipped)', '83-ops-plant.js', ' demand_p4: () => (S.power.dem ? S.power.dem[4] : 0),', '', [1, 4], /MISSING/],
];

// Note: runs one mutant: applies the edit in a temp copy, evaluates only the named checks, returns [ok, detail].
async function runOne([name, file, from, to, mustFail, reason]) {
  return withMutantDir({ prefix: 'stagger-mutant', edits: [[file, from, to]] }, async (dir) => {
    const r = await evaluate(dir, mustFail);
    const failedChecks = mustFail.map((n) => r.find((x) => x[3] === n)).filter((x) => x && !x[1]);
    const msg = failedChecks.map((x) => JSON.stringify(x[2])).join(' ');
    if (failedChecks.length !== mustFail.length) return [false, 'checks that did not fail: ' + mustFail.filter((n) => !failedChecks.some((x) => x[3] === n))];
    return failedChecks.every((x) => reason.test(JSON.stringify(x[2]))) ? [true, msg] : [false, 'failed for another reason: ' + msg.slice(0, 200)];
  });
}

(async () => {
  const wk = process.argv.find((a) => a.startsWith('--worker='));
  if (wk) {
    const dir = process.argv.find((a) => a.startsWith('--dir=')).slice(6);
    const out = await collect(dir, wk.slice(9));
    process.stdout.write('\n@@' + JSON.stringify(out));
    return;
  }
  let failed = 0;
  const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' :: ' + JSON.stringify(d))); if (!c) failed++; };
  if (process.argv.includes('--no-mutants') && process.argv.includes('--mutants-only')) throw new Error('--no-mutants and --mutants-only exclude each other');
  if (!process.argv.includes('--mutants-only')) for (const [n, c, d] of await evaluate(SRC)) ok(n, c, d);
  if (!process.argv.includes('--no-mutants')) {
    for (const m of MUTANTS) {
      try { const [c, d] = await runOne(m); ok('mutant "' + m[0] + '" fails check(s) ' + m[4].join(',') + ' by its reason', c, d); } catch (e) { ok('mutant "' + m[0] + '" runs', false, e.message); }
    }
  }
  console.log(failed ? 'FAIL first-cycle-stagger: ' + failed + ' failure(s)' : 'ALL PASS first-cycle-stagger');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
