#!/usr/bin/env node
'use strict';
// Note: C-029 AC1/AC2 (A40): the general plan resolver (P.plan, O.plans) over the real parser, dependency model and engine limits, frozen revision identities and lineage stamps.
// Note: evidence class Simulation verified on the candidate worker files; no browser.
// Usage: node scripts/guided-plan-check.cjs [--mutate=NAME | --mutate=__list__]
// Note: mutants: regex-recognition | name-filter | plan-ignores-deps | args-not-effective | lineage-from-runs | unknown-guessed
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['regex-recognition', 'name-filter', 'plan-ignores-deps', 'args-not-effective', 'lineage-from-runs', 'unknown-guessed'];
const LANG = '82-ops-lang.js';
// Note: each edit breaks exactly one rule in a copy of the language file; anchors must appear once (replaceOnce enforces it).
const EDITS = {
  'regex-recognition': [[LANG, 'if (env.depth + 1 > LIM.runDepth) {', 'if (env.depth + 1 > 2) {']],
  'name-filter': [[LANG, 'const tgt = runTarget(n.name, env.near);', 'const tgt = /^(observ|series|obs_)/.test(n.name) ? runTarget(n.name, env.near) : null;']],
  'plan-ignores-deps': [[LANG, 'deps: [...sh.deps.values()].filter((d) => d.program !== rootId),', 'deps: [],']],
  'args-not-effective': [[LANG, 'Object.assign(childLocals, argVals);', 'void argVals;']],
  'lineage-from-runs': [[LANG, 'function lineageOf(op) { return (op && op.origin && op.origin.lineage) || null; }',
    'function lineageOf(op) { const out = []; let r = op && op.origin ? runs.get(op.origin.run) : null; while (r) { out.unshift({ run: r.id, program: r.program, rev: r.rev, contentId: (progs.get(r.program).revisions.find((v) => v.rev === r.rev) || {}).contentId, args: null }); r = r.parent ? runs.get(r.parent) : null; } return out.length ? out : null; }']],
  'unknown-guessed': [[LANG, 'function guessNothing(e) { return UNK; }', 'function guessNothing(e) { return 0; }']],
};

const TERM = 'term.science.prog';
const HEAD = (name, extra) => `PROCEDURE ${name}\n\nSETTINGS\n  scope : SCI_OBS  = science.telescope\n  archive : RX_STORE = records.observatory_plates\n${extra || ''}\nSTEPS\n`;
const OBS = (t, d, sp) => `${sp || '  '}  scope.observe\n${sp || '  '}    target = ${t}\n${sp || '  '}    duration = ${d}\n${sp || '  '}    destination = archive\n`;
const leafText = (name, o = {}) => HEAD(name, `  target : ENUM = ${o.target || 'thalia'}\n  exposure : DURATION = ${o.exposure || '40 s'}\n`) + `  010  scope.observe\n         target = target\n         duration = exposure\n         destination = archive\n${o.comment ? '' : ''}END\n` + (o.comment ? `-- ${o.comment}\n` : '');
const wrapText = (name, callee, args) => `PROCEDURE ${name}\n\nSETTINGS\n  target : ENUM = thalia\n  exposure : DURATION = 40 s\n\nSTEPS\n  010  RUN ${callee}\n${(args || ['target = target', 'exposure = exposure']).map((a) => '         ' + a + '\n').join('')}END\n`;
const ruleText = (name, trig, body) => `RULE ${name}\n\nSETTINGS\n  gnc : FLT_CTL = flight.gnc\n  lead : DURATION = 25 min\n\nTRIGGER\n${trig.map((l) => '  ' + l + '\n').join('')}  REPEAT IGNORE\n\nSTEPS\n  010  RUN ${body.name}\n${(body.args || []).map((a) => '         ' + a + '\n').join('')}END\n`;

// Note: seeded generator (LCG) so every run builds the same programs.
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 260))); };
  const w = createSimulation({ seed: 7, directory });
  await w.init();
  const O = w.sandbox.H.ops;
  const P = O.prog;
  if (!P.plan || !O.plans || !O.plans.resolve || !O.plans.match || !O.lang.walkSteps) return ['API missing: O.prog.plan / O.plans.resolve / O.plans.match / O.lang.walkSteps'];
  const install = (name, text, kind) => { const r = P.install({ id: name, name, text, host: 'ctl.science', subsystem: 'science', kind }); if (!r.ok) throw new Error('install ' + name); return name; };
  const ser = (plan) => plan.ops.map((o) => [o.device, o.member, Object.keys(o.args).sort().map((k) => k + '=' + (o.args[k].unknown ? '?' : JSON.stringify(o.args[k].value)))].join('|'));
  const argOf = (op, k) => (op.args[k] && op.args[k].unknown ? '?' : op.args[k] && op.args[k].value);
  const norm = (v) => (v && typeof v === 'object' && v.q ? { q: v.q, v: v.v } : v);
  const actualSem = (ops) => ops.map((o) => [o.device, o.member, Object.keys(o.args).sort().map((k) => k + '=' + JSON.stringify(norm(o.args[k]))).join(',')]);
  const plannedSem = (plan) => plan.ops.map((o) => [o.device, o.member, Object.keys(o.args).sort().map((k) => k + '=' + JSON.stringify(o.args[k].value)).join(',')]);
  const ranOps = (id, args) => {
    const before = new Set(O.op.list().map((o) => o.id));
    const r = P.run(id, null, args ? { args } : {});
    if (!r.ok) return { err: r.diags && r.diags[0] && (r.diags[0].code || r.diags[0].msg), ops: [] };
    O.advance(3, 150);
    return { runId: r.runId, ops: O.op.list().filter((o) => !before.has(o.id) && o.origin && o.origin.lineage && o.origin.lineage[0].run === r.runId) };
  };

  // Note: 1 leaf and trigger forms.
  install('obs_leaf', leafText('obs_leaf'));
  ok(O.lang.validate(leafText('obs_leaf'), {}).ok, 'fixture leaf validates');
  const lp = P.plan('obs_leaf');
  ok(lp && lp.planId && /^plan-/.test(lp.planId) && lp.root.program === 'obs_leaf' && lp.root.rev === 1 && /^c-[0-9a-f]{32}$/.test(lp.root.contentId || ''), 'leaf plan has id and frozen root identity', lp && lp.root);
  ok(lp && lp.ops.length === 1 && lp.ops[0].device === 'science.telescope' && lp.ops[0].member === 'observe' && lp.ops[0].args.target.value === 'thalia' && norm(lp.ops[0].args.duration.value).v === 40 && lp.ops[0].args.destination.value === 'records.observatory_plates', 'leaf op resolves device, member and effective args', lp && lp.ops);
  ok(lp && lp.trigger.kind === 'manual' && lp.trigger.next === null, 'procedure trigger is manual', lp && lp.trigger);
  const now = O.clock.t;
  const trig = {
    at: ['plan_at', ruleText('plan_at', ['AT 20:40'], { name: 'obs_leaf' }), 'at'],
    every: ['plan_every', ruleText('plan_every', ['EVERY 30 min'], { name: 'obs_leaf' }), 'every'],
    when: ['plan_when', ruleText('plan_when', ['WHEN gnc.eclipse_in < lead', '  FOR 30 s', 'LEVEL'], { name: 'obs_leaf' }), 'level'],
    edge: ['plan_edge', ruleText('plan_edge', ['WHEN gnc.eclipse_in < lead', 'EDGE'], { name: 'obs_leaf' }), 'edge'],
  };
  for (const [key, [name, text, kind]] of Object.entries(trig)) {
    install(name, text);
    const p = P.plan(name);
    ok(p && p.trigger.kind === kind, 'trigger form ' + key + ' resolves to kind ' + kind, p && p.trigger);
    ok(p && ser(p).join() === ser(lp).join(), 'rule ' + key + ' reaches the leaf op through RUN', p && ser(p));
    ok(p && p.deps.length === 1 && p.deps[0].program === 'obs_leaf' && p.deps[0].contentId === lp.root.contentId, 'rule ' + key + ' freezes the dependency identity', p && p.deps);
    if (key === 'at') {
      const dt = (20 * 3600 + 40 * 60 - O.clock.shipHour() * 3600 + 86400) % 86400;
      ok(p && Number.isFinite(p.trigger.next) && Math.abs(p.trigger.next - (now + (dt < 1 ? dt + 86400 : dt))) < 2 && p.trigger.unknown === false, 'AT resolves the next occurrence from the ship clock', p && p.trigger);
    }
    if (key === 'every') ok(p && p.trigger.period === 1800 && Number.isFinite(p.trigger.next) && p.trigger.unknown === false, 'EVERY resolves period and next', p && p.trigger);
    if (key === 'when' || key === 'edge') ok(p && p.trigger.next === null && p.trigger.unknown === true && /resolved when triggered/i.test(p.trigger.note || ''), key + ' trigger is unknown / resolved when triggered', p && p.trigger);
  }
  install('plan_bind', `BINDING plan_bind\n  ON science.telescope.expose_button PRESSED\n  RUN obs_leaf\n    target = aurora\n  REPEAT BUSY\nEND\n`, 'binding');
  const bp = P.plan('plan_bind');
  ok(bp && bp.trigger.kind === 'binding' && bp.trigger.next === null && bp.trigger.unknown === true && bp.ops.length === 1 && bp.ops[0].args.target.value === 'aurora', 'binding resolves its receiver with operand override', bp && [bp.trigger, bp.ops]);

  // Note: 2 nested wrappers with other names; the engine refuses depth 5.
  const chain = (n, prefix, leaf, tail) => {
    let callee = leaf;
    for (let k = n; k >= 1; k--) { const nm = prefix + k; install(nm, wrapText(nm, callee, k === 1 && tail ? tail : null)); callee = nm; }
    return callee;
  };
  const direct = P.plan('obs_leaf');
  for (const n of [1, 2, 3, 4]) {
    const top = chain(n, 'zz_wrap' + n + '_', 'obs_leaf', ['target = target', 'exposure = exposure']);
    const pl = P.plan(top);
    ok(pl && ser(pl).join() === ser(direct).join(), n + ' nested procedure(s) with other names resolve to the same op', pl && ser(pl));
    ok(pl && pl.deps.length === n && pl.limits.truncated === false, n + ' nested procedure(s) list n dependencies', pl && pl.deps);
    ok(pl && O.plans.equivalent(pl, direct).match === true, 'wrappers equivalent to the direct call by resolved ops', pl && O.plans.equivalent(pl, direct));
  }
  const top4 = chain(5, 'zz_deep_', 'obs_leaf');
  const p4 = P.plan(top4);
  ok(p4 && p4.limits.truncated === true && p4.unknown.length > 0 && p4.ops.every((o) => o.unknown), 'five nested procedures (leaf at depth 5) give unknown, not a fabricated op', p4 && [p4.limits, p4.unknown, p4.ops]);
  const r4 = ranOps(top4);
  ok(r4.ops.length === 0, 'engine really refuses depth 5 (no op issued)', r4.ops.length);
  install('zz_cyc_a', wrapText('zz_cyc_a', 'zz_cyc_b'));
  install('zz_cyc_b', wrapText('zz_cyc_b', 'zz_cyc_a'));
  const pc = P.plan('zz_cyc_a');
  ok(pc && pc.unknown.length > 0 && pc.ops.length <= 1, 'a cycle gives unknown and terminates', pc && pc.unknown);

  // Note: 3 other target, EACH over a group, dynamic values.
  install('obs_imager', HEAD('obs_imager', '  imager : SCI_OBS = science.survey_imager\n') + '  010  imager.observe\n         target = deep_field\n         duration = 10 s\n         destination = archive\nEND\n');
  const ip = P.plan('obs_imager');
  ok(ip && ip.ops.length === 1 && ip.ops[0].device === 'science.survey_imager' && ip.ops[0].args.target.value === 'deep_field', 'other target device resolves', ip && ip.ops);
  const grp = 'transport.spokes';
  const members = O.equip.group(grp);
  install('each_spokes', `PROCEDURE each_spokes\n\nSETTINGS\n  spokes : GROUP<LIFT_CTL> = ${grp}\n\nSTEPS\n  010  EACH s IN spokes\n  020    SET s.service VALUE independent\n       ENDEACH\nEND\n`);
  const ep = P.plan('each_spokes');
  ok(ep && ep.ops.length === members.length && members.length >= 2 && ep.ops.map((o) => o.device).join() === members.join() && ep.ops.every((o) => o.member === 'service' && o.args.value.value === 'independent'), 'EACH expands over the group members in order', ep && ep.ops.map((o) => o.device));
  const eachRun = ranOps('each_spokes');
  ok(eachRun.ops.map((o) => o.device).join() === members.join(), 'EACH expansion equals the ops issued', eachRun.ops.map((o) => o.device));
  install('dyn_read', HEAD('dyn_read', '  gnc : FLT_CTL = flight.gnc\n  mode : INT = 3\n') + `  010  READ gnc.eclipse_in INTO wait\n  020  scope.observe\n         target = thalia\n         duration = wait\n         destination = archive\n  030  IF wait > 5 min\n  040    scope.observe\n           target = aurora\n           duration = 10 s\n           destination = archive\n       ENDIF\n  050  IF mode >= 3\n  060    scope.observe\n           target = deep_field\n           duration = 10 s\n           destination = archive\n       ENDIF\n  070  IF mode >= 4\n  080    scope.observe\n           target = rings\n           duration = 10 s\n           destination = archive\n       ENDIF\nEND\n`);
  const dp = P.plan('dyn_read');
  ok(dp && dp.ops.length >= 3 && dp.ops[0].args.duration.unknown === true && dp.ops[0].args.duration.value === undefined, 'dynamic sample value is unknown, not guessed', dp && dp.ops[0]);
  ok(dp && dp.ops[1] && dp.ops[1].conditional === true && dp.ops[1].args.target.value === 'aurora', 'unknown IF marks its branch conditional', dp && dp.ops[1]);
  ok(dp && dp.ops.some((o) => o.args.target.value === 'deep_field' && !o.conditional) && !dp.ops.some((o) => o.args.target.value === 'rings'), 'known IF follows the real branch (literal setting)', dp && dp.ops.map((o) => o.args.target.value));
  ok(dp && dp.unknown.length > 0 && dp.trigger.kind === 'manual', 'plan lists unknown paths', dp && dp.unknown);

  // Note: 4 differential property test: generated programs, predicted ordered ops equal the ops the engine issued.
  const R = rng(20261020);
  const pick = (a) => a[Math.floor(R() * a.length)];
  let gid = 0;
  const gen = (depth) => {
    const name = 'gp_' + (++gid);
    const lines = [];
    let step = 0;
    const next = () => String(++step * 10).padStart(3, '0');
    const n = 2 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) {
      const c = R();
      if (c < 0.34) lines.push(`  ${next()}  scope.observe\n         target = ${pick(['thalia', 'deep_field', 'aurora', 'rings'])}\n         duration = ${pick(['20 s', '40 s', '2 min'])}\n         destination = archive`);
      else if (c < 0.5) lines.push(`  ${next()}  scope.observe\n         target = tgt\n         duration = dur\n         destination = archive`);
      else if (c < 0.62) lines.push(`  ${next()}  IF mode >= ${pick([1, 2, 3])}\n  ${next()}    scope.observe\n           target = ${pick(['thalia', 'aurora'])}\n           duration = 10 s\n           destination = archive\n         ENDIF`);
      else if (c < 0.68) lines.push(`  ${next()}  EACH sp IN spokes\n  ${next()}    SET sp.service VALUE ${pick(['normal', 'independent'])}\n         ENDEACH`);
      else if (depth > 0) {
        const child = gen(depth - 1);
        const ops = [];
        if (R() < 0.6) ops.push('tgt = ' + pick(['thalia', 'aurora', 'deep_field', 'tgt']));
        if (R() < 0.5) ops.push('dur = ' + pick(['15 s', '30 s', 'dur']));
        if (R() < 0.5) ops.push('mode = ' + pick(['1', '2', '3', 'mode']));
        lines.push(`  ${next()}  RUN ${child}${ops.map((a) => '\n           ' + a).join('')}`);
      }
    }
    const text = `PROCEDURE ${name}\n\nSETTINGS\n  scope : SCI_OBS = science.telescope\n  archive : RX_STORE = records.observatory_plates\n  spokes : GROUP<LIFT_CTL> = ${grp}\n  tgt : ENUM = ${pick(['thalia', 'deep_field'])}\n  dur : DURATION = ${pick(['40 s', '10 s'])}\n  mode : INT = ${pick([1, 2, 3])}\n\nSTEPS\n${lines.join('\n')}\nEND\n`;
    install(name, text);
    return name;
  };
  let checked = 0;
  let totalOps = 0;
  for (let k = 0; k < 40; k++) {
    const root = gen(1 + Math.floor(R() * 3));
    const text = O.prog.get(root).active.text;
    const v = O.lang.validate(text, {});
    if (!v.ok) continue;
    const pl = P.plan(root);
    const run = ranOps(root);
    if (run.err) { fails.push('generated program ' + root + ' did not start: ' + run.err); continue; }
    const rr = O.runs.get(run.runId);
    checked++;
    totalOps += run.ops.length;
    const pa = JSON.stringify(plannedSem(pl)), aa = JSON.stringify(actualSem(run.ops));
    ok(pa === aa, 'differential: plan ' + root + ' predicts the issued ops', { planned: pa.slice(0, 160), actual: aa.slice(0, 160) });
    ok(pl.unknown.length === 0 && pl.ops.every((o) => !o.conditional && !o.unknown), 'differential: ' + root + ' has no unknowns', pl.unknown);
    const lin = run.ops.length ? run.ops[0].origin.lineage : null;
    ok(run.ops.length === 0 || (lin && lin[0].program === root && lin[0].contentId === pl.root.contentId), 'lineage root equals the frozen root contentId (' + root + ')', lin && lin[0]);
    const m = O.plans.match(pl, run.ops);
    ok(m.match === true, 'match accepts the real execution of ' + root, m.differences && m.differences.slice(0, 2));
    void rr;
  }
  ok(checked >= 25 && totalOps >= 40, 'enough generated programs validated and ran', { checked, totalOps });

  // Note: 5 frozen plan, changed dependency revision, changed effective argument, lineage independent of the run register, persistence.
  const mid = 'zz_wrap3_1';
  const frozenPl = (() => { const s = P.save(mid, wrapText(mid, 'zz_wrap3_2', ['target = aurora', 'exposure = exposure']), TERM); return s; })();
  ok(frozenPl && frozenPl.ok, 'Save of the root wrapper succeeds', frozenPl && (frozenPl.diags || []).map((d) => d.code + ' ' + d.msg));
  const fp = O.plans.forProgram(mid);
  ok(fp && fp.root.program === mid && fp.root.rev === 2 && fp.ops[0] && fp.ops[0].args.target.value === 'aurora', 'Save freezes a plan for the new revision', fp && fp.root);
  ok(O.plans.get(fp.planId) && O.plans.get(fp.planId).planId === fp.planId && O.plans.list().length >= 1, 'plan store returns the frozen plan');
  const run1 = ranOps(mid);
  ok(O.plans.match(fp, run1.ops).match === true && run1.ops.length === 1, 'frozen plan matches its own execution', O.plans.match(fp, run1.ops));
  ok(O.plans.stale(fp).stale === false, 'plan is current while dependencies are unchanged');
  // Note: a comment-only dependency edit changes the revision identity but not the ops.
  const leafNew = leafText('obs_leaf') + '-- edited comment\n';
  const sv = P.save('obs_leaf', leafNew, TERM);
  ok(sv && sv.ok, 'dependency Save succeeds', sv && (sv.diags || []).map((d) => d.code + ' ' + d.msg));
  const run2 = ranOps(mid);
  const m2 = O.plans.match(fp, run2.ops);
  ok(m2.match === false && m2.differences.some((d) => /^deps\.obs_leaf\.(contentId|rev)$/.test(d.path) && d.planned !== d.actual), 'changed dependency revision breaks the match and names the path', m2.differences);
  ok(m2.differences.some((d) => d.path === 'deps.obs_leaf.rev' && d.planned === 1 && d.actual === 2), 'difference carries the revision ids', m2.differences);
  ok(O.plans.stale(fp).stale === true && O.plans.stale(fp).differences.some((d) => /obs_leaf/.test(d.path)), 'stale() sees the installed dependency change', O.plans.stale(fp));
  // Note: a changed default argument in the dependency changes the effective args.
  const sv2 = P.save('zz_wrap3_2', wrapText('zz_wrap3_2', 'zz_wrap3_3', ['target = target', 'exposure = 90 s']), TERM);
  ok(sv2 && sv2.ok, 'second dependency Save succeeds', sv2 && (sv2.diags || []).map((d) => d.code + ' ' + d.msg));
  const run3 = ranOps(mid);
  const m3 = O.plans.match(fp, run3.ops);
  ok(m3.match === false && m3.differences.some((d) => /^ops\[0\]\.args\.duration/.test(d.path)), 'changed effective argument names the arg path', m3.differences);
  // Note: lineage lives on the operation; 65 more finished runs prune the run register.
  install('tiny_proc', `PROCEDURE tiny_proc\n\nSTEPS\n  010  LOG "x"\nEND\n`);
  for (let k = 0; k < 65; k++) { P.run('tiny_proc', null, {}); O.advance(0.5, 4); }
  ok(!O.runs.get(run1.runId), 'run register pruned the early run (fixture)');
  ok(!O.runs.get(run2.runId), 'run register pruned the second run too (fixture)');
  ok(O.plans.match(fp, run1.ops).match === true, 'the earlier real execution still matches after pruning');
  ok(O.plans.match(fp, run2.ops).differences.some((d) => d.path === 'deps.obs_leaf.contentId'), 'pruned run: the stamp on the op still shows the changed dependency', O.plans.match(fp, run2.ops).differences);
  const lineage = (run1.ops[0] || { origin: {} }).origin.lineage;
  ok(Array.isArray(lineage) && lineage.length === 4 && lineage[0].program === mid && lineage[3].program === 'obs_leaf' && lineage[0].run && /^c-/.test(lineage[3].contentId), 'every op carries the whole run chain root first', lineage);
  // Note: match returns the differing op path for a changed target.
  const fp2 = O.plans.resolve(leafText('zz_probe', { target: 'rings' }));
  const mm = O.plans.match(fp2, [{ device: 'science.telescope', member: 'observe', args: { target: 'aurora', duration: { q: 'DURATION', v: 40, u: 's' }, destination: 'records.observatory_plates' }, origin: {} }]);
  ok(mm.match === false && mm.differences.some((d) => d.path === 'ops[0].args.target' && d.planned === 'rings' && d.actual === 'aurora'), 'match names the differing arg path', mm.differences);
  // Note: persistence key.
  ok(O.persist.keys().includes('plans'), 'persistence key plans is registered');
  const snap = O.persist.snapshot();
  ok(snap.parts.plans && JSON.stringify(snap.parts.plans).includes(fp.planId), 'snapshot holds the frozen plan', snap.parts.plans && Object.keys(snap.parts.plans));
  const resolved = O.plans.resolve(leafText('zz_pure'));
  ok(resolved && resolved.ops.length === 1 && !O.plans.list().some((x) => x.planId === resolved.planId && x.root.program === 'zz_pure'), 'resolve(text) is pure: nothing is stored');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok plan check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'plan-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
