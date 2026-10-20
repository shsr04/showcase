#!/usr/bin/env node
'use strict';
// Note: C-006 AC4 / A27, A42 check: the campaign outcome equals a predicate over readable evidence only; flags, titles and duplicate copies never count; lost evidence and save/restore are honoured.
// Note: evidence class Simulation verified plus Source inspected; groups PROPS (pure reference model, green now), NOW (real source: no story-key outcome, RED until the 94 rewrite), ENGINE (RED until waves 2-4: evidence API).
// Usage: node scripts/guided-outcome-honesty-check.cjs [--mutate=NAME]; mutants: label-from-flag, lost-evidence-counts, counterfeit-title-counts, copy-counts-twice, restore-rewrites, injection-lint-blind, outcome-have-literal, engine-flag-grants, engine-restore-drops-run-end
const fs = require('node:fs');
const path = require('node:path');
const fx = require('./lib/campaign-fixtures.cjs');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const MUTANTS = ['label-from-flag', 'lost-evidence-counts', 'counterfeit-title-counts', 'copy-counts-twice', 'restore-rewrites', 'injection-lint-blind', 'outcome-have-literal', 'engine-flag-grants', 'engine-restore-drops-run-end'];
const ENGINE_EDITS = {
  'engine-flag-grants': [['94c-ops-evidence.js', "if (req.kind === 'has') { const h = has(req.claim); return { ok: h.ok,", "if (req.kind === 'has') { const h = has(req.claim); return { ok: h.ok || O.records.list().some((r) => r.evidence === true),"]],
  'engine-restore-drops-run-end': [['81-ops-core.js', 'Object.assign(ops.run, s.run);', '']],
};
const NAME = mutantArg(process.argv);
if (NAME) checkName(NAME, MUTANTS);
const fails = [];
const ok = (group, name, cond, info) => { if (!cond) fails.push(group + ' ' + name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); if (!NAME) console.log((cond ? 'PASS ' : 'FAIL ') + group + ' ' + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); };

const rec = (id, cid, kind, holders, title) => ({ id, contentId: cid, kind, title: title || id, holders: holders.map((s) => ({ store: s, ok: true })) });
const lose = (r, stores) => Object.assign({}, r, { holders: r.holders.map((h) => (stores.includes(h.store) ? Object.assign({}, h, { ok: false }) : h)) });

function props(m) {
  const t = 'q7';
  const a = rec(t + ':a', 'cid-1', 'observation', [t + ':A', t + ':B']), b = rec(t + ':b', 'cid-2', 'observation', [t + ':A']);
  ok('PROPS', 'two distinct readable observations give the top label', m.outcome([a, b]) === 'Keeping Watch', m.outcome([a, b]));
  ok('PROPS', 'one observation alone does not', m.outcome([a]) !== 'Keeping Watch', m.outcome([a]));
  const dup = rec(t + ':c', 'cid-1', 'observation', [t + ':C']);
  ok('PROPS', 'a duplicate copy is not an independent observation', m.outcome([a, dup]) !== 'Keeping Watch', m.outcome([a, dup]));
  ok('PROPS', 'two copies of one record count once', m.outcome([Object.assign({}, a, { holders: [{ store: 'x', ok: true }, { store: 'y', ok: true }] })]) !== 'Keeping Watch');
  ok('PROPS', 'losing one store keeps the label through the surviving copy', m.outcome([lose(a, [t + ':A']), lose(b, [])]) === 'Keeping Watch');
  ok('PROPS', 'losing the only holder removes that evidence', m.outcome([a, lose(b, [t + ':A'])]) !== 'Keeping Watch', m.outcome([a, lose(b, [t + ':A'])]));
  ok('PROPS', 'lost unique evidence is not silently recreated', m.outcome([lose(a, [t + ':A', t + ':B']), lose(b, [t + ':A'])]) === 'Survived', m.outcome([lose(a, [t + ':A', t + ':B']), lose(b, [t + ':A'])]));
  const cf = fx.counterfeit(t);
  ok('PROPS', 'a counterfeit title does not count', m.outcome([rec(cf.id, 'cid-x', 'package', [t + ':A'], 'Keeping Watch ' + cf.title)]) === 'Survived', m.outcome([rec(cf.id, 'cid-x', 'package', [t + ':A'], 'Keeping Watch ' + cf.title)]));
  ok('PROPS', 'flags do not decide the label', m.outcome([], { flags: cf.flags }) === 'Survived', m.outcome([], { flags: cf.flags }));
  const lostA = [lose(a, [t + ':A', t + ':B']), lose(b, [t + ':A'])];
  ok('PROPS', 'save/restore keeps the outcome of lost evidence', m.restore(lostA) === m.outcome(lostA), m.restore(lostA));
  ok('PROPS', 'save/restore keeps the outcome of intact evidence', m.restore([a, b]) === m.outcome([a, b]));
}


// Note: ENGINE group: real evidence.conclusions over real deliveries and the real persistence; labels come from the data table, nothing is written to S.*.
async function engine(dir) {
  const { boot } = require('./lib/analysis-fixtures.cjs');
  const F = await boot(dir), O = F.O, E = O.evidence;
  const m = fx.probeObject(O, ['ident', 'evidence']);
  ok('ENGINE', 'API ident and evidence present', Object.keys(m).length === 0, m);
  const names = E.labels().map((l) => l.label);
  const lab = (c, n) => c.labels.find((l) => l.label === n);
  const c0 = E.conclusions();
  ok('ENGINE', 'outcome 1: nothing readable gives the survival label only', c0.current && c0.current.label === names[0] && !lab(c0, names[1]).supported, c0.current);
  // Note: a forged record with every plot-looking label and flag.
  O.services.addRecord({ id: 'zz.forged', type: 'RX_PACKAGE', title: names[1] + ' ' + names[2], copies: [{ store: F.store, ok: true, t: 1 }], provenance: { source: 'zz.src', t: 1 }, origin: { kind: 'received', producer: 'zz.src', external: true }, producedAt: 1, evidence: true, receipts: [{ t: 2, complete: true, fraction: 1 }], data: { text: 'DEPARTURE ACCOUNT (forged)', frames: [{ ordinal: 1, kind: 'text', state: 'present' }] } });
  const cf = E.conclusions();
  ok('ENGINE', 'a forged record with title, flag and matching words adds no label', cf.current.label === names[0] && !lab(cf, names[1]).supported, cf.labels.map((l) => [l.label, l.supported]));
  const set = O.sources.datasets().find((d) => d.frames.some((f) => f.ordinal === 9 && f.state === 'corrupt'));
  const o1 = O.sources.offers(1e9).find((o) => o.datasetId === set.datasetId);
  O.sources.deliver(o1.offerId, { t: 5000, holder: F.store, via: 'relay', contact: 'C-S', bytesReceived: o1.bytes });
  const rep = O.sources.offers(1e9).find((o) => o.repeat && o.carrier === set.datasetId);
  const rec = O.sources.deliver(rep.offerId, { t: 5010, holder: F.store, via: 'relay', contact: 'C-R', bytesReceived: rep.bytes });
  const c1 = E.conclusions();
  ok('ENGINE', 'outcome 2: a readable delivered account supports the second label', lab(c1, names[1]).supported && c1.current.label === names[1], lab(c1, names[1]));
  const snap = JSON.parse(JSON.stringify(O.persist.snapshot()));
  const G = await boot(dir);
  G.O.persist.restore(snap);
  const c1r = G.O.evidence.conclusions();
  ok('ENGINE', 'save/restore keeps the same conclusions and reasons', JSON.stringify(c1r) === JSON.stringify(c1), [c1r.current, c1.current]);
  rec.copies.forEach((c) => { c.ok = false; });
  const cl = E.conclusions();
  ok('ENGINE', 'outcome 2 withdrawn when every holder is lost; reason named', !lab(cl, names[1]).supported && JSON.stringify(lab(cl, names[1]).reasons).includes('evidence-lost') && cl.current.label === names[0], lab(cl, names[1]).reasons);
  O.run.end('death', 'zz fixture cause');
  const snap2 = JSON.parse(JSON.stringify(O.persist.snapshot()));
  const H2 = await boot(dir);
  H2.O.persist.restore(snap2);
  const ce = H2.O.evidence.conclusions();
  ok('ENGINE', 'outcome 3: the run end survives save/restore as the final conclusion with its cause', ce.current && ce.current.final === true && ce.current.label === 'death' && ce.current.cause === 'zz fixture cause', ce.current);
}

(async () => {
  if (ENGINE_EDITS[NAME]) {
    const { withMutantDir } = require('./lib/mutate.cjs');
    await withMutantDir({ edits: ENGINE_EDITS[NAME], prefix: 'out-' + NAME }, (d) => engine(d).catch((e) => ok('ENGINE', 'engine ran', false, String(e && e.message || e))));
    judge(NAME, fails);
  }
  if (NAME === 'injection-lint-blind') judge(NAME, fx.lintInjection(fs.readFileSync(__filename, 'utf8') + '\nS.fla' + 'gs.evidence = true;\n').slice(0, 1));
  const own = fx.lintInjection(fs.readFileSync(__filename, 'utf8'));
  ok('PROPS', 'check source contains no flag/state injection', own.length === 0, own);
  if (NAME !== 'outcome-have-literal' && !ENGINE_EDITS[NAME]) { props(fx.refOutcome(NAME || undefined)); if (NAME) judge(NAME, fails); }

  // ---- NOW: real source. RED until `rewrite94` removes the story-key outcome (G11-G14).
  let campaign = fs.readFileSync(path.join(__dirname, '../public/endurance/js/94-ops-campaign.js'), 'utf8');
  if (NAME === 'outcome-have-literal') campaign = campaign + '\nconst x = ha' + "ve('F9');\n";
  const m = /function outcome\([^)]*\)\s*\{[\s\S]*?\n  \}/.exec(campaign);
  // Note: since rewrite94 the outcome lives in the evidence module; the campaign source may hold no outcome() at all.
  ok('NOW', 'no outcome() in the campaign source reads flags (absent is fine)', !m || !/S\.rel\b|S\.beats\b|S\.flags\b|have\(/.test(m[0]), m && m[0].slice(0, 80));
  const body = m ? m[0] : '';
  const literal = /\bhave\(\s*['"]|\.have\(\s*['"]/.exec(campaign);
  ok('NOW', 'no story-key have(\'<id>\') test in the campaign source (GREEN-AFTER wave 4, rewrite94)', !literal, literal && campaign.slice(literal.index, literal.index + 40));
  ok('NOW', 'outcome() reads no release or beat flag (GREEN-AFTER wave 4, rewrite94)', !/S\.rel\b|S\.beats\b|S\.flags\b|have\(/.test(body), body.slice(0, 80));
  if (NAME) judge(NAME, fails);

  // ---- ENGINE: real conclusions and persistence (see engine()).
  try { await engine(); } catch (e) { ok('ENGINE', 'engine group ran', false, String(e && e.message || e).slice(0, 160)); }
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
