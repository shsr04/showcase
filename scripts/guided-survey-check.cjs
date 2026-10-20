#!/usr/bin/env node
'use strict';
// Note: C-017 AC2/AC3 (A23) check: survey text states only what the crawler's sensors establish; completing spindle_survey adds only a SURVEY record, no seal wording and no campaign flag.
// Note: Usage: node scripts/guided-survey-check.cjs [--mutate=NAME]; mutants run the same scenario on a patched copy of the JS directory and exit 1 with MUTANT-KILLED (lib/mutate.cjs contract).
// Note: Mutants: seal-handler-reinstated (a spindle_survey line claims an intact seal), no-reading-says-undamaged (equipment without a condition reading reads as no visible damage).
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { withMutantDir, runMutant, mutantArg } = require('./lib/mutate.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
const MUT = mutantArg(process.argv);
let failed = 0, firstFail = '';
const ok = (name, cond, info) => { if (!cond) { if (!failed) firstFail = name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 200)); failed++; } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info))); if (!cond && MUT) throw Object.assign(new Error(firstFail), { code: 'ERR_ASSERTION' }); };
// Note: each mutant is one exact-string edit; a missing anchor is a crash (exit 2), never a silent pass.
const PATCH = {
  'seal-handler-reinstated': ['84-ops-services.js', "    if (j.target) lines.push(conditionText(j.target));", "    if (/spindle/.test(String(j.route0 || ''))) lines.push('Port B transfer kit seal intact');\n    if (j.target) lines.push(conditionText(j.target));"],
  'survey-claims-seal': ['84-ops-services.js', "    const summary = lines[0] || 'nothing recorded';", "    lines.push('seal intact (survey camera)');\n    const summary = lines[0] || 'nothing recorded';"],
  'boundary-ignored': ['84-ops-services.js', "if (o && !O.op.finished(o) && o.id === j.owner) failOp(o, code, DCK, j.failDetail);", "if (o && !O.op.finished(o) && o.id === j.owner) O.op.update(o, { status: 'done', progress: 1, note: 'cycle ignored' });"],
  'no-reading-says-undamaged': ['84-ops-services.js', "g === undefined ? 'condition not observed (no damage reading at this equipment)'", "g === undefined ? 'no visible damage'"],
};
// Note: a seal or witness claim is never a sensor result of a crawler survey; "condition not observed" is the allowed wording for equipment without a reading.
const SEAL = /seal|witness|tamper/i;

async function scenario(dir) {
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  const J = (c) => JSON.parse(ev('JSON.stringify(' + c + ') || "null"'));
  try {
    await w.init(); await w.jump(301);
    const T = 'term.docking.prog';
    const surveys = () => J("H.ops.records.list().filter((r) => r.type === 'SURVEY').map((r) => r.id)");
    const recCount = () => J('H.ops.records.list().length');
    const flags0 = Object.keys(J('H.ops.campaign.state().flags || {}'));
    const rec0 = recCount(), sv0 = surveys().length;
    const run = async (route) => {
      const m = J(`(() => { const x = H.ops.dispatch.call('docking.sequencer', 'mission', { route: ${JSON.stringify(route)} }, { terminal: ${JSON.stringify(T)} }); return { ok: x.ok, id: x.op && x.op.id }; })()`);
      let st = null;
      for (let t = 0; t < 9000 && m.ok; t += 30) { st = J(`(() => { const o = H.ops.op.get(${JSON.stringify(m.id)}); return o ? { status: o.status, code: o.error && o.error.code } : null; })()`); if (st && (st.status === 'done' || st.status === 'failed')) break; await w.jump(30); }
      return { m, st };
    };
    // ---- spindle_survey: the port route survey
    const sp = await run('spindle_survey');
    ok('spindle_survey is accepted and finishes done', sp.m.ok && sp.st && sp.st.status === 'done', sp);
    const after = surveys();
    ok('A23: exactly one new SURVEY record is written', after.length === sv0 + 1, [sv0, after]);
    ok('A23: the survey adds no other record', recCount() === rec0 + 1, [rec0, recCount()]);
    const rec = J(`H.ops.records.get(${JSON.stringify(after[after.length - 1] || 'none')})`) || {};
    const lines = (rec.data && rec.data.findings) || [];
    ok('A23: the SURVEY record lists sensor lines', lines.length > 0 && lines.every((l) => typeof l === 'string' && / : |: /.test(l)), lines);
    ok('A23: no survey line makes a seal, witness or tamper claim', !lines.some((l) => SEAL.test(l)) && !SEAL.test((rec.data && rec.data.summary) || '') && !SEAL.test(rec.title || ''), lines.filter((l) => SEAL.test(l)));
    // Note: a line may say "no visible damage" only for equipment that has a condition reading; the others say "condition not observed".
    const claim = lines.filter((l) => /no visible damage/.test(l)).map((l) => l.split(':')[0].trim());
    const bad = claim.filter((id) => !J(`(() => { const e = H.ops.equip.get(${JSON.stringify(id)}); if (!e) return true; const s = e.state || {}; return typeof s.integrity === 'number' || typeof s.damage === 'number' || !!H.ops.memberOf(${JSON.stringify(id)}, 'condition') || ${JSON.stringify(id)} in (H.ops.services.state().dmg || {}); })()`));
    ok('A23: "no visible damage" appears only for equipment with a damage or condition reading', bad.length === 0, bad);
    const newFlags = Object.keys(J('H.ops.campaign.state().flags || {}')).filter((k) => !flags0.includes(k) && /survey|seal|spindle/i.test(k));
    ok('A23: completing spindle_survey sets no campaign flag (patch to 94-ops-campaign.js: remove S.flags.spindleSurvey)', newFlags.length === 0, newFlags);
    // ---- seal claims never come from a second route either
    const hs = await run('hull_survey_s6');
    ok('hull_survey_s6 finishes done', hs.m.ok && hs.st && hs.st.status === 'done', hs);
    const all = surveys().map((id) => J(`H.ops.records.get(${JSON.stringify(id)})`));
    ok('no SURVEY record of any route has a seal claim', all.every((r) => !((r.data && r.data.findings) || []).some((l) => SEAL.test(l))), all.map((r) => r.id));
    // ---- crawler blockage boundary: a closed supply shows the actual boundary, never a fabricated survey
    ok('the sequencer history is a real record, not a seal image', J("H.ops.records.get('records.docking.port_b_sequencer_baseline')") !== null, null);
    // ---- blocked crawler boundary: the lock has no supply, the mission fails with its cause and writes no survey
    const svBefore = surveys().length;
    ev("for (const k of Object.keys(H.ops.plant.S.breakers)) if (/eclss|dock|spindle|lock/.test(k)) H.ops.plant.S.breakers[k].state = 'tripped'");
    const bl = await run('spindle_survey');
    const blOp = J(`(() => { const o = H.ops.op.get(${JSON.stringify(bl.m.id)}); return o ? { status: o.status, code: o.error && o.error.code, detail: o.error && o.error.detail } : null; })()`);
    ok('A23: a blocked crawler mission fails with a coded cause, not success', bl.m.ok && blOp && blOp.status === 'failed' && !!blOp.code && /no acknowledgement path|supply|blocked/i.test(blOp.detail || ''), blOp);
    ok('A23: a blocked mission writes no survey record', surveys().length === svBefore, [svBefore, surveys().length]);
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
}

if (MUT) {
  runMutant(MUT, Object.keys(PATCH), () => {
    const [file, from, to] = PATCH[MUT];
    return withMutantDir({ edits: [[file, from, to]], prefix: 'survey' }, async (dir) => { await scenario(dir); return { failed, detail: firstFail }; });
  });
} else {
  scenario(JS).then(() => process.exit(failed ? 1 : 0), (e) => { console.error(e.stack); process.exit(2); });
}
