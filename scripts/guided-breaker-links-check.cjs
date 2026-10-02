#!/usr/bin/env node
'use strict';
// Note: E-025 regression: EVERY registered breaker (power.cb.*) has a control link from ctl.power and answers open and close from the power controller; breakers registered after lateInit (circuits created by other modules' attach calls) are no exception.
// Note: evidence class: Simulation verified (candidate worker files via scripts/lib/simulation.cjs); no browser.
// Run: node scripts/guided-breaker-links-check.cjs [--no-mutants]
// Attention: the mutant removes the late-registration link edge and must make the suite FAIL.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');

const REAL = path.resolve(__dirname, '../public/endurance/js');
// Note: the eight breakers that were registered after the network-edge loop of 83-ops-plant lateInit (E-LINK-0217 on every call); named so a regression names them.
const LATE = ['power.cb.s1.controls'].concat(['s1', 's2', 's3', 's4', 's5', 's6', 'garden'].map((b) => 'power.cb.' + b + '.transport'));

async function suite(dir, quiet) {
  const res = [];
  const ok = (name, cond, detail) => { res.push({ name, pass: !!cond, detail }); if (!cond) console.log((quiet ? '  ' : '') + 'FAIL ' + name + ' :: ' + JSON.stringify(detail).slice(0, 3000)); };
  let sim = null;
  const fresh = async () => { if (sim) sim.close && sim.close(); sim = createSimulation({ seed: 731, directory: dir }); await sim.init(); await sim.jump(301); };
  const ev = (code) => vm.runInContext(code, sim.sandbox);
  const J = (code) => JSON.parse(ev('JSON.stringify(' + code + ')'));
  try {
    await fresh();
    const ids = J("H.ops.equip.list((e) => /^power\\.cb\\./.test(e.id) && (e.groups || []).includes('power.breakers')).map((e) => e.id)").sort();
    ok('registered breakers: the 8 late ones and at least 30 in all', LATE.every((id) => ids.includes(id)) && ids.length >= 30, { n: ids.length, missing: LATE.filter((id) => !ids.includes(id)) });
    // Note: the breaker list is derived from the registry, never typed in: every registered breaker is checked.
    const reach = (id) => ev(`H.ops.net.reachable('ctl.power', ${JSON.stringify(id)})`);
    const unreachable = ids.filter((id) => !reach(id));
    ok('every registered breaker is reachable from ctl.power (' + ids.length + ' breakers)', !unreachable.length, unreachable);
    const bad = [], selfIsolating = [];
    for (const id of ids) {
      const state = () => J(`(() => { const r = H.ops.dispatch.read(${JSON.stringify(id)}, 'state', { host: 'ctl.power' }); return r.sample ? r.sample.v : null; })()`);
      const call = (name) => J(`(() => { const r = H.ops.dispatch.call(${JSON.stringify(id)}, ${JSON.stringify(name)}, {}, { host: 'ctl.power' }); return { ok: !!r.ok, code: r.diag && r.diag.code }; })()`);
      const o = call('open');
      if (!o.ok) { bad.push(id + ': open refused ' + o.code); continue; }
      await sim.jump(1);
      const s1 = state(), pathOpen = reach(id);
      if (s1 !== 'open' && pathOpen) bad.push(id + ': state after open is ' + s1);
      const c = call('close');
      await sim.jump(2);
      const s2 = state();
      if (c.ok && s2 === 'closed') continue;
      // Note: a breaker that feeds the network switch on its own path cuts the path when opened (physics, not a missing link); it is named, and the world is rebuilt.
      if (!pathOpen) { selfIsolating.push(id); await fresh(); continue; }
      bad.push(id + ': close failed' + (c.ok ? ' (state ' + s2 + ')' : ' refused ' + c.code));
    }
    ok('open and close succeed from ctl.power for every registered breaker whose path survives its own opening', !bad.length, bad.slice(0, 40));
    ok('breakers that cut their own control path are few and all outside the eight late ones', selfIsolating.length < ids.length / 3 && !selfIsolating.some((id) => LATE.includes(id)), selfIsolating);
    if (!quiet) console.log('  self-isolating breakers (open cuts their own path): ' + selfIsolating.join(', '));
  } finally { sim && sim.close && sim.close(); }
  return res;
}

const MUTANTS = [
  { name: 'late breakers get no network edge (addDev no longer links after lateInit)', file: '83-ops-plant.js', edits: [['if (NET_LINKED) linkNet(id, def);', '']] },
];
function mutantDir(mu) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breaker-links-mutant-'));
  fs.cpSync(REAL, dir, { recursive: true });
  let text = fs.readFileSync(path.join(dir, mu.file), 'utf8');
  for (const [from, to] of mu.edits) {
    if (!text.includes(from)) throw new Error('mutant edit not found: ' + from);
    text = text.replace(from, to);
  }
  fs.writeFileSync(path.join(dir, mu.file), text);
  return dir;
}

async function main() {
  const t0 = Date.now();
  const res = await suite(REAL, false);
  let bad = res.filter((r) => !r.pass).length;
  console.log(`candidate: ${res.length - bad}/${res.length} pass (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  if (!process.argv.includes('--no-mutants')) {
    for (const mu of MUTANTS) {
      const dir = mutantDir(mu);
      try {
        const r = await suite(dir, true);
        const f = r.filter((x) => !x.pass);
        console.log((f.length ? 'PASS ' : 'FAIL ') + `mutant killed: ${mu.name} (${f.length} check(s) failed)`);
        if (!f.length) bad++;
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  if (bad) { console.error(bad + ' problem(s)'); process.exitCode = 1; } else console.log('breaker link checks passed' + (process.argv.includes('--no-mutants') ? '' : ' (mutant killed)'));
}
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
