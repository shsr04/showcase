'use strict';
// Note: guided records audit: every record registered at game start has a classified row in guided-records-audit.json, and no removed id is registered.
// Note: rules: 1 inherited records have rows and rows exist or are retired; 2 forbidden ids absent; 3 no live removal row without pendingRemoval; 4 records without a historical or pending row carry no campaign-step text; 5 an old save copy of a removed id is not restored.
// Note: rule 5 uses a copy of the live save with copies and lost entries for a removed id, instead of scripts/lib/mkold-save.cjs, which needs an old git tree booted.
// Note: usage: node scripts/guided-records-audit-check.cjs; env --mutate=NAME runs one mutant (exit 1, MUTANT-KILLED); --mutate=__list__ prints the names.
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./lib/walkgrid.cjs');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const MUTANTS = ['unlisted-record', 'forbidden-id', 'new-record-instruction', 'plot-substitute-live'];
const MUT = mutantArg(process.argv);
if (MUT) checkName(MUT, MUTANTS);

const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'guided-records-audit.json'), 'utf8'));
const PATTERNS = audit.instructionPatterns.map((s) => new RegExp(s));
const bodyOf = (r) => { const d = r.data || {}; return typeof d.text === 'string' ? d.text : JSON.stringify(d); };
const matches = (text) => PATTERNS.some((re) => re.test(text));
const fails = [];
// Note: prints one PASS line per rule, or one FAIL line per failure; failures also feed the mutant verdict.
function rule(n, label, list) {
  if (list.length) { for (const f of list) { console.log('FAIL rule ' + n + ': ' + f); fails.push('rule ' + n + ': ' + f); } return; }
  console.log('PASS rule ' + n + ': ' + label);
}

(async () => {
  const W = await boot({ settle: true });
  const O = W.O;
  const rows = audit.rows, byId = new Map(rows.map((r) => [r.id, r]));
  // Note: mutants are applied after boot, so the added record counts as registered at game start.
  if (MUT === 'unlisted-record') O.records.add({ id: 'records.probe.unlisted', type: 'LOG', title: 'Probe log', category: 'log', evidence: false, data: { text: 'D210 08:00  probe entry, nothing drawn.' }, copies: [], provenance: { source: 'mutant probe', t: 0 } });
  if (MUT === 'forbidden-id') O.records.add({ id: 'records.ops.wayfinding', type: 'NOTICE', title: 'Probe wayfinding', category: 'notice', evidence: false, data: { text: 'Level 1 wayfinding, north stair.' }, copies: [], provenance: { source: 'mutant probe', t: 0 } });
  if (MUT === 'new-record-instruction') O.records.add({ id: 'records.probe.instruction', type: 'NOTICE', title: 'Probe instruction', category: 'notice', evidence: false, data: { text: 'Press the button then wait for the light.' }, copies: [], provenance: { source: 'mutant probe', t: 0 } });
  if (MUT === 'plot-substitute-live') { const row = byId.get('records.observatory.ionescu_plan'); delete row.pendingRemoval; }

  const inherited = O.records.list();
  const liveIds = new Set(inherited.map((r) => r.id));
  const isLive = (id) => !!O.records.get(id);

  // Rule 1: every inherited record has a row; every row exists or is retired (pendingRemoval rows are tolerated).
  const r1 = [];
  if (byId.size !== rows.length) r1.push('duplicate row ids in audit');
  for (const r of inherited) if (!byId.has(r.id)) r1.push('unlisted registered record ' + r.id);
  for (const row of rows) if (!row.pendingRemoval && !row.retired && !liveIds.has(row.id)) r1.push('row missing from registration ' + row.id);
  rule(1, inherited.length + ' registered records each have a row (' + rows.length + ' rows)', r1);

  // Rule 2: no forbidden id is registered, and no retired row is registered.
  const r2 = [];
  for (const id of audit.forbiddenIds) if (isLive(id)) r2.push('forbidden id registered ' + id);
  for (const row of rows) if (row.retired && isLive(row.id)) r2.push('retired id registered ' + row.id);
  rule(2, 'no forbidden or retired id is registered (' + audit.forbiddenIds.length + ' forbidden)', r2);

  // Rule 3: a registered record marked remove must carry pendingRemoval.
  const r3 = rows.filter((row) => row.disposition === 'remove' && !row.pendingRemoval && isLive(row.id)).map((row) => 'remove without pendingRemoval is registered ' + row.id);
  rule(3, 'no live record is marked remove without pendingRemoval', r3);

  // Rule 4: generated records (no row) and non-historical rows carry no campaign-step text; instructionBearing agrees with the patterns.
  // Note: a record written at run time through the product's store writer is the generated sample for this rule.
  let generated = null, wrote = null;
  for (const s of O.recordStores.list()) {
    wrote = O.recordStores.append(s.id, { type: 'LOG', title: 'Probe log', category: 'log', body: 'D210 08:00  probe entry, nothing drawn.' });
    if (wrote && wrote.ok) { generated = O.records.get(wrote.id); break; }
  }
  const all = O.records.list();
  const r4 = [];
  if (!generated) r4.push('no run-time record could be written to a store (' + JSON.stringify(wrote) + ')');
  for (const r of all) {
    const row = byId.get(r.id), text = bodyOf(r), m = matches(text);
    const exempt = !!row && (row.historical || row.pendingRemoval);
    if (!exempt && m) r4.push('campaign-step text in non-historical record ' + r.id);
    if (row && row.instructionBearing !== m) r4.push('instructionBearing mismatch for ' + r.id + ' (row ' + row.instructionBearing + ', text ' + m + ')');
  }
  rule(4, 'no non-historical or generated record carries campaign-step text (' + all.length + ' records, generated ' + (generated ? generated.id : 'none') + ')', r4);

  // Rule 5: an old save copy and lost entry for a removed id does not bring it back.
  const r5 = [];
  const snap = O.persist.snapshot();
  const old = JSON.parse(JSON.stringify(snap));
  const removed = audit.forbiddenIds.concat(rows.filter((row) => row.retired).map((row) => row.id));
  const svc = old.parts && old.parts.services;
  if (!svc) r5.push('save snapshot has no services part');
  else {
    svc.copies = Object.assign({}, svc.copies || {});
    svc.lost = Object.assign({}, svc.lost || {});
    for (const id of removed) { svc.copies[id] = [{ store: 'store.haven_a', ok: true, t: 0 }]; svc.lost[id] = 0; }
    O.persist.restore(old);
    for (const id of removed) if (isLive(id)) r5.push('old save re-added ' + id);
    if (O.recordStores.lost().some((x) => removed.includes(x.id))) r5.push('lost list shows a removed id');
    O.persist.restore(snap);
  }
  rule(5, 'an old save holding removed ids does not re-add them (' + removed.length + ' ids)', r5);

  if (MUT) judge(MUT, fails, fails[0]);
  if (fails.length) { console.log('guided-records-audit-check FAILED: ' + fails.length + ' failure(s)'); process.exit(1); }
  console.log('guided-records-audit-check OK: ' + rows.length + ' audit rows, ' + inherited.length + ' inherited records');
  process.exit(0);
})().catch((e) => { console.error('guided-records-audit-check ERROR ' + (e && e.stack || e)); process.exit(1); });
