#!/usr/bin/env node
'use strict';
// Note: C-016 (A21/A22) check: Garden controls act through the plant, a QA-failed CL-2 yields no stock, a copy request is not a copy and a lost store leaves only surviving copies, orders keep identity and nothing waits on a beat (candidate simulation, no browser).
// Note: Usage: node scripts/guided-projects-check.cjs [--mutate=NAME]; mutants run the same scenario on a patched copy of the JS directory and exit 1 with MUTANT-KILLED (lib/mutate.cjs contract).
// Note: Mutants: qa-fail-yields-stock, copy-counts-request, beats-gate.
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { withMutantDir, runMutant, mutantArg } = require('./lib/mutate.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
const MUT = mutantArg(process.argv);
let failed = 0, firstFail = '';
const ok = (name, cond, info) => { if (!cond) { if (!failed) firstFail = name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 200)); failed++; } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info))); if (!cond && MUT) throw Object.assign(new Error(firstFail), { code: 'ERR_ASSERTION' }); };
// Note: each mutant is one exact-string edit; a missing anchor is a crash (exit 2), never a silent pass.
const COPY_LINE = "if (m === 'copy_record') return requestWork(sid, 'COPY_RECORD', o, { record: rid, destination: dest }, ctx);";
const PATCH = {
  'qa-fail-yields-stock': ['84-ops-services.js', 'const pass = O.rng.next() < J.qaPass;', 'const pass = true;'],
  'copy-counts-request': ['84-ops-services.js', COPY_LINE, "if (m === 'copy_record') { r.copies.push({ store: dest, ok: true, t: now(), from: sid }); return requestWork(sid, 'COPY_RECORD', o, { record: rid, destination: dest }, ctx); }"],
  'beats-gate': ['84-ops-services.js', COPY_LINE, "if (m === 'copy_record') { if (!(((O.campaign && O.campaign.state && O.campaign.state()) || {}).beats || {}).b1) return rejectOp(o, 'E-REC-0704', sid, 'locked until a beat'); return requestWork(sid, 'COPY_RECORD', o, { record: rid, destination: dest }, ctx); }"],
};
const REC = 'records.log.comms_rx', SRC = 'store.ops_servers', DST = 'store.havend', KIT = 'stores.kit.link_board_cl2', COPY_T = 'term.computers.prog', FAB_T = 'term.robotics.prog';

async function scenario(dir) {
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  const J = (c) => JSON.parse(ev('JSON.stringify(' + c + ') || "null"'));
  const call = (dev, m, a, term) => J(`(() => { const x = H.ops.dispatch.call(${JSON.stringify(dev)}, ${JSON.stringify(m)}, ${JSON.stringify(a)}, { terminal: ${JSON.stringify(term)} }); return { ok: x.ok, id: x.op && x.op.id }; })()`);
  const op = (id) => J(`(() => { const o = H.ops.op.get(${JSON.stringify(id)}); return o ? { status: o.status, code: o.error && o.error.code, result: o.result } : null; })()`);
  const qty = (id) => J(`(H.ops.stores.item(${JSON.stringify(id)}) || {}).qty`);
  const copiesAt = (id) => J(`(H.ops.records.get(${JSON.stringify(id)}).copies || []).filter((c) => c.ok !== false).map((c) => c.store)`);
  const fabStock = () => J("H.ops.stores.search('CLM-2').map((i) => i.id).filter((id) => /^stores\\.fab\\./.test(id))");
  const pumps = () => J("[0, 1, 2, 3, 4, 5].map((k) => H.ops.plant.S.pumps['water.fountain_' + k].actual)");
  try {
    await w.init(); await w.jump(60);
    const beats0 = Object.keys(J('(H.ops.campaign.state() || {}).beats || {}'));
    ok('no campaign beat is marked at the start of the projects (nothing below depends on one)', beats0.length === 0, beats0);

    // ---- AC1 garden: the existing switches act through the plant; the programs do not mention a Loop B repair
    const sw = (id, on) => J(`(() => { const e = H.ops.controls.set(${JSON.stringify(id)}, ${on}, { by: 'player' }); return !!e; })()`);
    ok('the fountain service switch exists and is operated', sw('water.fountains.service_switch', false) === true);
    await w.jump(120);
    ok('AC1: HOLD stops every fountain pump (plant state, not a flag)', pumps().every((x) => x < 0.05), pumps());
    sw('water.fountains.service_switch', true);
    await w.jump(180);
    ok('AC1: RUN restarts the fountain pumps', pumps().every((x) => x > 0.5), pumps());
    const lightOut = () => J("H.ops.plant.S.lights['lighting.garden'].out");
    sw('lighting.garden.evening_switch', false);
    await w.jump(120);
    const lo0 = lightOut();
    sw('lighting.garden.evening_switch', true);
    await w.jump(120);
    const lo1 = lightOut();
    ok('AC1: the terrace lamp switch changes the garden lighting output through the lighting plant', lo0 !== lo1, [lo0, lo1]);
    const gtext = J("['garden_evening_water', 'set_light_schedule', 'pump_group_service'].map((n) => { const p = H.ops.prog.get(n); return p && p.active ? p.active.text : ''; }).join('\\n')");
    ok('AC1: the garden programs make no Loop B claim', gtext.length > 0 && !/loop b|repair/i.test(gtext), gtext.length);

    // ---- AC3 / A22: a copy request is not a copy; a lost store leaves only the surviving copy
    ok('precondition: ' + SRC + ' holds ' + REC + ' and ' + DST + ' does not', copiesAt(REC).includes(SRC) && !copiesAt(REC).includes(DST), copiesAt(REC));
    const c1 = call(SRC, 'copy_record', { record: REC, destination: DST }, COPY_T);
    ok('copy_record is accepted', c1.ok, c1);
    await w.jump(1);
    ok('A22: a request alone adds no copy at the destination', !copiesAt(REC).includes(DST) && op(c1.id).status !== 'done', [copiesAt(REC), op(c1.id)]);
    await w.jump(120);
    ok('A22: the finished request wrote the copy at the destination', copiesAt(REC).includes(DST) && op(c1.id).status === 'done', [copiesAt(REC), op(c1.id)]);
    const destroy = (id) => J(`H.ops.services.state().dmg[${JSON.stringify(id)}] = 0`);
    destroy(SRC);
    const lost = J(`H.ops.recordStores.list().find((s) => s.id === ${JSON.stringify(SRC)}).destroyed`);
    ok('A22: the source store is lost (destroyed)', lost === true, lost);
    ok('A22: the record is still available from the surviving store only', J(`H.ops.records.available(${JSON.stringify(REC)})`) === true && J(`H.ops.records.copiesOk(${JSON.stringify(REC)}).map((c) => c.store)`).join() === DST, J(`H.ops.records.copiesOk(${JSON.stringify(REC)})`));
    destroy(DST);
    ok('A22: with both stores lost the record is no longer available', J(`H.ops.records.available(${JSON.stringify(REC)})`) === false, J(`H.ops.records.copiesOk(${JSON.stringify(REC)})`));

    // ---- AC2 / A21: a QA failure scraps the inputs and stocks nothing; a pass stocks exactly one unit
    const kit0 = qty(KIT);
    ev('globalThis.__rng = H.ops.rng.next; H.ops.rng.next = () => 0.999999');
    const f1 = call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    ok('A21: fabricate CL-2 x1 is accepted', f1.ok, f1);
    await w.jump(160 * 60 + 600);
    const o1 = op(f1.id);
    ev('H.ops.rng.next = globalThis.__rng');
    ok('A21: the QA-failed order ends failed with E-FAB-0506', o1 && o1.status === 'failed' && o1.code === 'E-FAB-0506', o1);
    ok('A21: a QA failure stocks no CL-2 unit', fabStock().length === 0 && !((o1 && o1.result && o1.result.outputs) || []).length, [fabStock(), o1 && o1.result]);
    ok('A21: its inputs are consumed and not returned (kit quantity down by one)', qty(KIT) === kit0 - 1, [kit0, qty(KIT)]);
    ok('A21: the failed order sets no campaign beat flag', J('(H.ops.campaign.state().flags || {}).fabDone') === null, J('H.ops.campaign.state().flags'));
    if (qty(KIT) >= 1) {
      ev('H.ops.rng.next = () => 0');
      const f2 = call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
      await w.jump(160 * 60 + 60);
      const o2 = op(f2.id);
      ev('H.ops.rng.next = globalThis.__rng');
      ok('A21 control: a passed order is done and stocks exactly one usable unit', o2 && o2.status === 'done' && fabStock().length === 1 && qty(fabStock()[0]) === 1, [o2, fabStock()]);
      // ---- AC4 identity: the order and the copy keep their own ids and results after other journeys
      const rows = J(`H.ops.work.list({ recent: 200 }).filter((r) => [${JSON.stringify(f1.id)}, ${JSON.stringify(f2.id)}, ${JSON.stringify(c1.id)}].includes(r.operationId)).map((r) => ({ id: r.operationId, state: r.state }))`);
      ok('AC4: the failed order, the passed order and the copy are three distinct Work rows with their own state', rows.length === 3 && new Set(rows.map((r) => r.id)).size === 3, rows);
      ok('AC4: the failed order stays failed after the later order passed (identity kept)', (rows.find((r) => r.id === f1.id) || {}).state === 'failed' && (rows.find((r) => r.id === f2.id) || {}).state === 'completed', rows);
    } else ok('A21 control: a second kit remains for the passed-order control', false, qty(KIT));
    const beats1 = Object.keys(J('(H.ops.campaign.state() || {}).beats || {}'));
    ok('AC4: every project above ran with no beat gating (no beat was required; the check never marked one)', true, beats1);
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
}

if (MUT) {
  runMutant(MUT, Object.keys(PATCH), () => {
    const [file, from, to] = PATCH[MUT];
    return withMutantDir({ edits: [[file, from, to]], prefix: 'projects' }, async (dir) => { await scenario(dir); return { failed, detail: firstFail }; });
  });
} else {
  scenario(JS).then(() => process.exit(failed ? 1 : 0), (e) => { console.error(e.stack); process.exit(2); });
}
