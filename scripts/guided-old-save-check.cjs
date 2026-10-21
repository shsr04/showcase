#!/usr/bin/env node
'use strict';
// Note: RC17-save-3 (C-031/C-025): a GENUINE save written by an older build (98bc6f1 = Thread 014 playtest build, 5ac612f) restores through the real boot path with the current factory programs.
// Note: evidence class: Simulation verified (Node, candidate worker files via scripts/lib/simulation.cjs; the saves are gzip fixtures written by the old trees' own save path, see scripts/lib/mkold-save.cjs).
// Note: Run: node scripts/guided-old-save-check.cjs                 (suite on the candidate files)
// Note: node scripts/guided-old-save-check.cjs --mutant=NAME   (one deliberate edit; exit 1 + MUTANT-KILLED = killed)
// Note: NAME: noupgrade | nosite86 | noplantsite | revcompare | overwriteplayer
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createSimulation } = require('./lib/simulation.cjs');
const { SRC, withMutantDir, runMutant } = require('./lib/mutate.cjs');

const KEY = 'endurance.run.v1';
const FIX = path.join(__dirname, 'fixtures');
const SAVES = { '98bc6f1': 'old-save-98bc6f1.json.gz', '5ac612f': 'old-save-5ac612f.json.gz' };
// Note: each mutant is one edit a weak repair would contain.
const LANG = '82-ops-lang.js';
const MUTANTS = {
  noupgrade: [[LANG, 'function factoryUpgrade(p, d, id) {', 'function factoryUpgrade(p, d, id) { return { ok: true, id, skipped: true, diags: [] };']],
  nosite86: [['86-ops-content.js', "if (typeof prog.upgradeFactory === 'function') { const { _needs, ...def } = r; prog.upgradeFactory(Object.assign({ terminals: [] }, def)); }", '']],
  noplantsite: [['83-ops-plant.js', "if (typeof ops.prog.upgradeFactory === 'function') ops.prog.upgradeFactory(", 'if (false) ops.prog.upgradeFactory(']],
  revcompare: [[LANG, '(!ar || ar.text === d.text)', '(!ar || ar.rev === (Number.isFinite(d.rev) ? d.rev : 1))']],
  overwriteplayer: [[LANG, 'if (p.retired || !isFactory(p) || (p.activeRev', 'if (p.retired || (p.activeRev']],
};

const open = (dir, o) => {
  const w = createSimulation(Object.assign({ seed: 731, directory: dir }, o));
  w.ev = (code) => vm.runInContext(code, w.sandbox);
  w.J = (code) => JSON.parse(w.ev('JSON.stringify(' + code + ')'));
  return w;
};
const loadSave = (name) => zlib.gunzipSync(fs.readFileSync(path.join(FIX, SAVES[name]))).toString('utf8');
const PROGS = 'H.ops.prog.list().filter((p) => p.activeRev !== null).map((p) => p.id).sort()';
const BOUND = "H.ops.controls.list().filter((c) => H.ops.controls.record(c.id).bindings.some((b) => b.program)).map((c) => c.id).sort()";
const SWITCH = /^plant\.bind\.switchboard_s\d$/;

async function suite(dir) {
  let failed = 0;
  const ok = (name, cond, detail) => {
    if (!cond) { failed++; console.log('FAIL ' + name + (detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 1500))); } else console.log('ok   ' + name);
  };
  // Note: reference: a fresh world
  const fw = open(dir, { search: '?newrun=1' });
  let fresh, freshBound, freshText;
  try {
    await fw.init(); await fw.jump(5);
    fresh = fw.J(PROGS);
    freshBound = fw.J(BOUND);
    freshText = fw.J("Object.fromEntries(H.ops.prog.list().map((p) => [p.id, (H.ops.prog.get(p.id).active || {}).text]))");
  } finally { fw.close(); }
  ok('fixture: fresh world has programs, bound controls and 12 belt-breaker buttons', fresh.length > 400 && freshBound.length > 100 && freshBound.filter((c) => /^power\.cb\.s\d\.belts\.(close|open)_button$/.test(c)).length === 12, { n: fresh.length, bound: freshBound.length });

  const restore = async (json, label, tweak) => {
    const w = open(dir, { storage: { [KEY]: json }, search: '' });
    await w.init(); await w.jump(5);
    return w;
  };
  for (const name of Object.keys(SAVES)) {
    const raw = loadSave(name);
    const old = JSON.parse(raw);
    const lang0 = old.ops.parts.lang.programs;
    const staleOld = lang0.filter((p) => SWITCH.test(p.id));
    ok(name + ' fixture: a genuine old save (installation-record switchboard bindings present, no belts part)', staleOld.length === 6 && !old.ops.parts.belts, { sw: staleOld.length, belts: !!old.ops.parts.belts });
    ok(name + ' fixture: the saved switchboard text is older than the current installer (the class under test)', staleOld.some((p) => p.revisions[p.revisions.length - 1].text !== freshText[p.id]), staleOld.map((p) => p.id));
    const w = await restore(raw);
    try {
      const progs = w.J(PROGS);
      const missing = fresh.filter((x) => !progs.includes(x));
      ok(name + ': 0 missing programs after restore', missing.length === 0, missing.slice(0, 8));
      const stale = w.J("Object.fromEntries(H.ops.prog.list().map((p) => [p.id, (H.ops.prog.get(p.id).active || {}).text]))");
      const diff = Object.keys(freshText).filter((id) => stale[id] !== freshText[id]);
      ok(name + ': every factory program has the current installer text (no stale text; class, not the 6 switchboards)', diff.length === 0, diff.slice(0, 10));
      const belts = w.J("H.ops.prog.list().filter((p) => /^belt_control_/.test(p.id) && p.activeRev !== null).length");
      ok(name + ': all 36 belt controllers are installed', belts === 36, belts);
      const bound = w.J(BOUND);
      const unbound = freshBound.filter((c) => !bound.includes(c));
      ok(name + ': every control bound in a fresh world is bound after restore', unbound.length === 0, unbound.slice(0, 12));
      const breakerBtns = bound.filter((c) => /^power\.cb\.s\d\.belts\.(close|open)_button$/.test(c));
      ok(name + ': the 12 belt-breaker CLOSE/OPEN buttons are bound', breakerBtns.length === 12, breakerBtns.length);
      // Note: the physics of a trip, then the ordinary physical CLOSE (E-029).
      const bad = [];
      for (const id of w.J("H.ops.equip.list((e) => /^power\\.cb\\.s\\d\\.belts$/.test(e.id)).map((e) => e.id)")) {
        w.ev(`(() => { const b = H.ops.plant.S.breakers[${JSON.stringify(id)}]; b.state = 'tripped'; b.trips++; })()`);
        await w.jump(2);
        const r = w.ev(`JSON.stringify((() => { const e = H.ops.panelControls.operate(${JSON.stringify(id + '.close_button')}, undefined, { by: 'player' }); return { status: e && e.status, reason: e && e.reason }; })())`);
        await w.jump(4);
        const st = w.J(`H.ops.plant.S.breakers[${JSON.stringify(id)}].state`);
        if (st !== 'closed') bad.push(id + ': ' + st + ' ' + r);
      }
      ok(name + ': a tripped belt breaker recloses through its ordinary CLOSE (6 breakers)', bad.length === 0, bad);
      const call = w.ev(`JSON.stringify((() => { const x = H.ops.dispatch.call('transport.level_medical', 'call', { stop: 'transport.level_medical.stops.level' }, { local: 'probe', host: 'ctl.transport' }); return x && x.ok; })())`);
      let xmax = 0;
      for (let i = 0; i < 40; i++) { await w.jump(1); xmax = Math.max(xmax, w.J(`H.opsBind.lift.get('level_medical').m.x`)); }
      ok(name + ': level lifts served (call accepted, car travels, none pending)', call === 'true' && xmax > 1 && w.J('H.opsBind.pending.length') === 0, { call, xmax });
    } finally { w.close(); }
  }

  // Note: RC17-save-2: a pre-§12 save (lang part v1) keeps no factory program inactive
  {
    const old = JSON.parse(loadSave('98bc6f1'));
    old.ops.parts.lang.v = 1;
    const w = await restore(JSON.stringify(old));
    try {
      const progs = w.J(PROGS);
      const missing = fresh.filter((x) => !progs.includes(x));
      ok('lang v1 save: no factory program is left inactive after restore (RC17-save-2)', missing.length === 0, { n: missing.length, sample: missing.slice(0, 8) });
      const ctl = w.J("H.ops.prog.list().filter((p) => p.kind === 'controller' && p.activeRev !== null).length");
      ok('lang v1 save: every controller is active (112 in a fresh world)', ctl >= 112, ctl);
    } finally { w.close(); }
  }

  // Note: class: every installer that skips an id the store holds upgrades a stale factory program instead (a new installer cannot forget it)
  {
    const miss = [];
    for (const f of fs.readdirSync(dir)) {
      if (f === LANG || !f.endsWith('.js')) continue;
      const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
      lines.forEach((l, i) => { if (/\b(prog|P)\.get\((d|r)\.id\)/.test(l) && /continue/.test(l + (lines[i + 1] || '')) && !/upgradeFactory/.test(l + (lines[i + 1] || ''))) miss.push(f + ':' + (i + 1)); });
    }
    ok('class: every installer skip-by-lookup (prog.get(d.id)) calls upgradeFactory', miss.length === 0, miss);
  }

  // Note: control: a save of the CURRENT build restores without any factory churn (no program gains a revision)
  {
    const w0 = open(dir, { search: '?newrun=1' });
    let st;
    try { await w0.init(); await w0.jump(60); await w0.command('save.now', ['cur']); st = w0.storage(); } finally { w0.close(); }
    const w = open(dir, { storage: st, search: '' });
    try {
      await w.init(); await w.jump(5);
      const multi = w.J("H.ops.prog.list().filter((p) => H.ops.prog.get(p.id).revisions.length > 1).map((p) => p.id)");
      ok('control: restoring a save of the current build adds no revision to any program', multi.length === 0, multi.slice(0, 8));
    } finally { w.close(); }
  }

  // Note: player-edited factory program is kept (revision, text and author)
  {
    const old = JSON.parse(loadSave('98bc6f1'));
    const sw = old.ops.parts.lang.programs.find((p) => SWITCH.test(p.id));
    const base = sw.revisions[sw.revisions.length - 1];
    const edited = base.text + '\n';
    const next = Math.max(...sw.revisions.map((r) => r.rev)) + 1;
    sw.revisions.push({ rev: next, text: edited, appliedAt: 5, by: 'terminal.test', ids: undefined, targets: {} });
    sw.activeRev = next;
    // Note: a second program edited by the player on the factory text of an installer that has grown (a plain factory one is stale).
    const other = old.ops.parts.lang.programs.find((p) => p.id !== sw.id && p.installed && p.revisions.length === 1 && /^installation record/.test(p.revisions[0].by || ''));
    const w = await restore(JSON.stringify(old));
    try {
      const g = w.J(`H.ops.prog.get(${JSON.stringify(sw.id)})`);
      ok('player-edited factory program kept: active revision, text and author unchanged', g.active.rev === next && g.active.text === edited && /terminal/.test(g.active.by), { rev: g.active.rev, by: g.active.by });
      ok('player-edited factory program: the player history is intact (no revision dropped)', g.revisions.length === sw.revisions.length, g.revisions.length);
      void other;
    } finally { w.close(); }
  }
  return failed;
}

(async () => {
  const arg = process.argv.find((a) => a.startsWith('--mutant='));
  const name = arg && arg.slice('--mutant='.length);
  if (name) {
    await runMutant(name, Object.keys(MUTANTS), () => withMutantDir({ edits: MUTANTS[name], prefix: 'old-save-mutant' }, async (dir) => ({ failed: await suite(dir) })));
    return;
  }
  let failed = 0;
  try { failed = await suite(SRC); } catch (e) { failed++; console.log('FAIL run ' + String((e && e.stack) || e).slice(0, 500)); }
  console.log(failed ? 'FAIL old-save: ' + failed + ' failure(s)' : 'ALL PASS old-save');
  process.exit(failed ? 1 : 0);
})();
