#!/usr/bin/env node
'use strict';
// Note: C-006 AC2 / A21, A23 check: a failed QA unit consumes its inputs and keeps its cause, a poor measurement is inconclusive, a blocked survey is blocked with the physical cause.
// Note: evidence class Simulation verified plus Source inspected; groups PROPS (pure reference model, green now), NOW (real error registry texts, green now), ENGINE (RED until waves 3-4: analysis evaluate API).
// Usage: node scripts/guided-failure-honesty-check.cjs [--mutate=NAME]; mutants: qa-fail-keeps-inputs, poor-plate-conclusive, blocked-survey-success, cause-random, injection-lint-blind, registry-drops-cause, engine-poor-conclusive, engine-qa-stocks-failed
const fs = require('node:fs');
const fx = require('./lib/campaign-fixtures.cjs');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const MUTANTS = ['qa-fail-keeps-inputs', 'poor-plate-conclusive', 'blocked-survey-success', 'cause-random', 'injection-lint-blind', 'registry-drops-cause', 'engine-poor-conclusive', 'engine-qa-stocks-failed'];
const ENGINE_EDITS = {
  'engine-poor-conclusive': [['94b-ops-analysis.js', "const verdict = anyMismatch ? 'mismatched' : allSupported ? 'supported' : 'inconclusive';", "const verdict = anyMismatch ? 'mismatched' : 'supported';"]],
  'engine-qa-stocks-failed': [['84-ops-services.js', 'const pass = O.rng.next() < J.qaPass;', 'const pass = true;']],
};
const NAME = mutantArg(process.argv);
if (NAME) checkName(NAME, MUTANTS);
const fails = [];
const ok = (group, name, cond, info) => { if (!cond) fails.push(group + ' ' + name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); if (!NAME) console.log((cond ? 'PASS ' : 'FAIL ') + group + ' ' + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); };

function props(m) {
  const arb = 'kit-' + 'zx9';
  const bad = m.qa({ [arb]: 3 }, arb, 0.1), good = m.qa({ [arb]: 3 }, arb, 0.9);
  ok('PROPS', 'failed unit consumed its input kit', bad.failed && bad.stock[arb] === 2, bad);
  ok('PROPS', 'failed unit is not stocked', bad.stocked === 0 && good.stocked === 1, [bad, good]);
  ok('PROPS', 'failed unit keeps a physical cause', bad.cause === 'unit failed acceptance test', bad);
  const poor = m.measure({ quality: 0.3, partial: false, warm: true }), partial = m.measure({ quality: 0.9, partial: true }), fine = m.measure({ quality: 0.8, partial: false });
  ok('PROPS', 'poor plate is inconclusive with a quality cause', poor.verdict === 'inconclusive' && /quality below 0\.55/.test(poor.cause), poor);
  ok('PROPS', 'partial integration is inconclusive', partial.verdict === 'inconclusive' && /partial/.test(partial.cause), partial);
  ok('PROPS', 'good plate may report a candidate', fine.verdict === 'candidate', fine);
  const blocked = m.survey({ blockedBy: 'lane obstructed at ' + arb }), free = m.survey({ blockedBy: null });
  ok('PROPS', 'blocked survey is blocked and names the cause', blocked.status === 'blocked' && /obstructed/.test(blocked.cause), blocked);
  ok('PROPS', 'unblocked survey is done', free.status === 'done' && free.cause === null, free);
}


// Note: ENGINE group: real analysis evaluator and the real fabrication op; the fabricator draw is forced through the rng handle only, no S.* write.
async function engine(dir, only) {
  const { boot } = require('./lib/analysis-fixtures.cjs');
  const F = await boot(dir), O = F.O;
  const miss = (() => { const m = fx.probeObject(O, ['analysis']); return m.analysis; })();
  ok('ENGINE', 'API analysis present', !miss, miss);
  const e0 = F.epoch();
  const set = (q) => [F.exposure('deep_field', e0 - 100, 0.9), F.exposure('thalia', e0 + 10, q), F.exposure('thalia', e0 + 60, 0.9), F.exposure('deep_field', e0 + 120, 0.9)];
  const good = O.analysis.evaluate('limb-point', set(0.9));
  const poor = O.analysis.evaluate('limb-point', set(0.3));
  ok('ENGINE', 'good observation set is supported (control)', good.verdict === 'supported', [good.verdict, good.reasons]);
  ok('ENGINE', 'poor observation is inconclusive and names the quality limit (measured and limiting value)', poor.verdict === 'inconclusive' && (poor.limits || []).some((l) => l.kind === 'quality' && l.measured === 0.3 && l.limit === 0.55), [poor.verdict, poor.limits]);
  const before = O.analysis.results().length;
  ok('ENGINE', 'an inconclusive evaluation is not kept as a result', before === 0, before);
  if (only === 'poor') return;
  // Note: QA readback: a failed unit ends E-FAB-0506, stocks nothing and consumes the feedstock (short job: bracket, 20 min).
  const w = F.w, J = (c) => JSON.parse(w.sandbox.H ? require('node:vm').runInContext('JSON.stringify(' + c + ') || "null"', w.sandbox) : 'null');
  const ev = (c) => require('node:vm').runInContext(c, w.sandbox);
  const KIT = 'stores.feed.aluminium_wire';
  const qty = () => J("(H.ops.stores.item('" + KIT + "') || {}).qty");
  const stock = () => J("H.ops.stores.search('BR-M6').map((i) => i.id).filter((id) => /^stores\\.fab\\./.test(id))");
  const k0 = qty();
  ev('globalThis.__rng = H.ops.rng.next; H.ops.rng.next = () => 0.999999');
  const c = J("(() => { const x = H.ops.dispatch.call('fab.printer_a', 'fabricate', { job: 'fab.jobs.bracket_m6', quantity: 1 }, { terminal: 'term.robotics.prog' }); return { ok: x.ok, id: x.op && x.op.id }; })()");
  await w.jump(20 * 60 + 300);
  const o = J("(() => { const o = H.ops.op.get('" + c.id + "'); return o ? { status: o.status, code: o.error && o.error.code } : null; })()");
  ev('H.ops.rng.next = globalThis.__rng');
  ok('ENGINE', 'QA-failed fabrication ends failed with E-FAB-0506', c.ok && o && o.status === 'failed' && o.code === 'E-FAB-0506', o);
  ok('ENGINE', 'QA failure stocks no unit (stock readback)', stock().length === 0, stock());
  ok('ENGINE', 'QA failure consumed the feedstock (not returned)', k0 >= 0.4 && Math.abs(qty() - (k0 - 0.4)) < 1e-6, [k0, qty()]);
}

(async () => {
  if (ENGINE_EDITS[NAME]) {
    const { withMutantDir } = require('./lib/mutate.cjs');
    await withMutantDir({ edits: ENGINE_EDITS[NAME], prefix: 'fail-' + NAME }, (d) => engine(d, NAME === 'engine-poor-conclusive' ? 'poor' : undefined).catch((e) => ok('ENGINE', 'engine ran', false, String(e && e.message || e))));
    judge(NAME, fails);
  }
  if (NAME === 'injection-lint-blind') judge(NAME, fx.lintInjection(fs.readFileSync(__filename, 'utf8') + '\nS.fla' + 'gs.released = true;\n').slice(0, 1));
  const own = fx.lintInjection(fs.readFileSync(__filename, 'utf8'));
  ok('PROPS', 'check source contains no flag/state injection', own.length === 0, own);
  if (NAME !== 'registry-drops-cause' && !ENGINE_EDITS[NAME]) { props(fx.refFailures(NAME || undefined)); if (NAME) judge(NAME, fails); }

  // ---- NOW: the real error registry states the consumption and cause rules (Source inspected).
  const src = fs.readFileSync(require('node:path').join(__dirname, '../public/endurance/js/84-ops-services.js'), 'utf8');
  let reg = src;
  if (NAME === 'registry-drops-cause') reg = reg.replace('scrapped and not stocked; its inputs are not returned', 'stocked');
  ok('NOW', 'E-FAB-0506 says the unit is scrapped, not stocked, inputs not returned', /E-FAB-0506'[^\]]*scrapped and not stocked; its inputs are not returned/.test(reg));
  ok('NOW', 'E-FAB-0508 says consumed inputs are not returned', /E-FAB-0508'[^\]]*consumed inputs are not returned/.test(reg));
  ok('NOW', 'QA failure path raises its own code with the unit and title', /fabFail\(fj, o, 'E-FAB-0506', 'unit ' \+ fj\.done \+ ' failed its acceptance test/.test(reg));
  if (NAME) judge(NAME, fails);

  // ---- ENGINE: real evaluator and real fabrication op (see engine()).
  try { await engine(); } catch (e) { ok('ENGINE', 'engine group ran', false, String(e && e.message || e).slice(0, 160)); }
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
