#!/usr/bin/env node
'use strict';
// Note: C-001 AC3 fast guard (F-1 of thread 015): added equipment must not move the sample times of existing equipment; Node vm, no browser, about 25 s.
// Note: root cause of F-1: ctlTick staggers the first cycle of a controller by its id-sorted rank, so 36 belt controllers moved every later controller by 36 ticks (9 s) and the door samples read by boundary_control.
// Note: checks: 1 all /samples/*/t leaves of the tree at t2 equal the committed 98bc6f1 reference; 2 the belt sense reading its downstream gate leaves every sample time unchanged; 3 a late-installed controller (any id) shifts nothing, an ordinary one does.
// Usage: node scripts/guided-first-cycle-stagger-check.cjs [--no-mutants]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');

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

function runWorker(dir, mode) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [__filename, '--worker=' + mode, '--dir=' + dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; });
    p.on('close', (c) => { try { resolve(JSON.parse(buf.slice(buf.lastIndexOf('\n@@') + 3))); } catch (e) { reject(new Error('worker ' + mode + ' exit ' + c + ': ' + buf.slice(-200))); } });
  });
}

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
    const badLoad = Object.keys(refLoad).filter((k) => Math.abs(refLoad[k] - base[k]) > 1e-9).map((k) => k + ' ' + refLoad[k] + ' -> ' + base[k]);
    res.push(['idle belts add no load: bus kW and shed demand equal the reference (' + Object.keys(refLoad).length + ' leaves)', Object.keys(refLoad).length >= 7 && badLoad.length === 0, badLoad.slice(0, 4), 4]);
    const bad = Object.keys(ref).filter((k) => k in base && ref[k] !== base[k]).map((k) => k + ' ' + ref[k] + ' -> ' + base[k]);
    res.push(['sample times of the tree equal the 98bc6f1 reference (' + Object.keys(ref).length + ' leaves)', Object.keys(ref).length > 100 && bad.length === 0, bad.slice(0, 6).concat([bad.length + ' differ']), 1]);
  }
  if (want(2)) { const d = diff(base, blind); res.push(['belt sense reading its downstream gate leaves every sample time unchanged', d.length === 0, d.slice(0, 6).concat([d.length + ' differ']), 2]); }
  if (want(3)) {
    const dl = diff(base, late), de = diff(base, early);
    res.push(['a controller installed late shifts no sample time (any id)', dl.length === 0, dl.slice(0, 4).concat([dl.length + ' differ']), 3]);
    res.push(['sanity: an ordinary controller with an early id does shift them (the check can see the mechanism)', de.length > 0, de.length, 0]);
  }
  return res;
}

// Note: copies the source tree and applies one text edit; returns the directory.
function mutantDir(file, from, to) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'stagger-mutant-'));
  for (const f of fs.readdirSync(SRC)) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
  const p = path.join(dir, file), s = fs.readFileSync(p, 'utf8');
  if (!s.includes(from)) throw new Error('mutant anchor missing in ' + file + ': ' + from.slice(0, 60));
  fs.writeFileSync(p, s.replace(from, to));
  return dir;
}
// Note: each mutant names the checks (by number) that must fail.
const MUTANTS = [
  ['belt sense refreshes a gate door sample (reads the leaf position)', '89a-ops-belts.js', 'b = O.atmo.boundary(row.gateDown); }', "b = O.atmo.boundary(row.gateDown); O.equip.get(row.gateDown).impl.read('position'); }", [2]],
  ['controller install ignores the late flag', '82-ops-lang.js', 'ctlProgs.sort((a, b) => ((a.late ? 1 : 0) - (b.late ? 1 : 0)) || (a.id < b.id ? -1 : 1));', 'ctlProgs.sort((a, b) => (a.id < b.id ? -1 : 1));', [1, 3]],
  ['belts install their controllers as ordinary ones', '89a-ops-belts.js', "by, late: true, text }); if (r && r.ok === false)", "by, late: false, text }); if (r && r.ok === false)", [1]],
  ['stopped belts keep a standby demand of 0.02 kW', '89a-ops-belts.js', 'U.kW * m.load : 0)', 'U.kW * m.load : 0.02)', [4]],
];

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
  for (const [n, c, d] of await evaluate(SRC)) ok(n, c, d);
  if (!process.argv.includes('--no-mutants')) {
    for (const [name, file, from, to, mustFail] of MUTANTS) {
      let dir;
      try { dir = mutantDir(file, from, to); } catch (e) { ok('mutant "' + name + '" applies', false, e.message); continue; }
      try {
        const r = await evaluate(dir, mustFail);
        const failedNums = mustFail.filter((n) => r.some((x) => x[3] === n && !x[1]));
        ok('mutant "' + name + '" fails check(s) ' + mustFail.join(','), failedNums.length === mustFail.length, failedNums);
      } catch (e) { ok('mutant "' + name + '" runs', false, e.message); }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(failed ? 'FAIL first-cycle-stagger: ' + failed + ' failure(s)' : 'ALL PASS first-cycle-stagger');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
