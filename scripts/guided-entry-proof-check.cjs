#!/usr/bin/env node
'use strict';
// Note: C-016 (RC16-g4b-5/-7) check: an entry op counts only with its physical result (destination copy, stocked output); a fabrication unit never starts on kits or feedstock another order has reserved (candidate simulation, no browser).
// Note: Usage: node scripts/guided-entry-proof-check.cjs [--mutate=NAME | --baseline] ; mutants run the same scenario against a patched copy of the JS directory and must exit 1 and name the first failing check (lib/mutate.cjs contract).
// Note: a baseline crash (an old tree lacks a function the scenario calls) counts as a failure, exit 1.
// Note: --baseline compares the 84/94 files of commit dfabf6d (the pre-repair tree, `git show dfabf6d:...`) and is expected to FAIL; ENTRY_FULL=1 forces the whole scenario for every mutant.
// Note: Mutants: kit-check-off, free-ignores-reservations, settle-proof-off, copy-proof-weak, fab-proof-weak; RC17-regress-3: holder-build-op-id, holder-reserve-op-id, holder-release-op-id, holder-of-order; RC17-regress-2: errors-unlisted-rob-replace, errors-unlisted-rob-inspect, errors-unlisted-com-receive; RC17-carry-8: receive-fraction-weak, receive-fraction-shape, receive-proof-off, receive-record-unchecked, replace-proof-weak, inspect-proof-weak, inspect-record-unchecked.
// Note: scenario order matters: copy proof (edited record_copy_job), happy-path CL-2 order, then a direct build against another order's reservation.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { runMutant, withMutantDir } = require('./lib/mutate.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
const MUT = ((process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9)) || null;
let failed = 0, firstFail = '';
const ok = (name, cond, info) => { if (!cond) { if (!failed) firstFail = name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160)); failed++; } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info))); };
// Note: each mutant is one exact-string edit; a missing anchor is a crash (exit 2), never a silent pass.
const PATCH = {
  'kit-check-off': ['84-ops-services.js', 'const kitShort = J.inputs.find((x) => fabFree(x.stock, fabHolderOf(fj)) + 1e-9 < x.qty);', 'const kitShort = null;'],
  'free-ignores-reservations': ['84-ops-services.js', "st.reservations.filter((r) => r.state === 'reserved' && r.job !== order)", "st.reservations.filter((r) => false && r.job !== order)"],
  'settle-proof-off': ['84-ops-services.js', "const miss = run.status === 'done' ? entryProofMiss(o, e) : null;", 'const miss = null;'],
  'copy-proof-weak': ['84-ops-services.js', "(r.copies || []).some((c) => c.store === dest && c.ok !== false) ? null", "(r.copies || []).length > 0 ? null"],
  'holder-build-op-id': ['84-ops-services.js', 'holder: fabHolder(order), job: jid,', 'holder: order || o.id, job: jid,'],
  'holder-reserve-op-id': ['84-ops-services.js', 'const holder = fabHolder(order);\n      const need', 'const holder = order || o.id;\n      const need'],
  'holder-release-op-id': ['84-ops-services.js', 'const holder = fabHolder(order);\n      for (const id of Object.keys(S.stock))', 'const holder = order || o.id;\n      for (const id of Object.keys(S.stock))'],
  'holder-of-order': ['84-ops-services.js', 'const fabHolderOf = (fj) => fj.holder || fj.order;', 'const fabHolderOf = (fj) => fj.order;'],
  'errors-unlisted-rob-replace': ['84-ops-services.js', "'E-ROB-0210', 'E-ROB-0215', 'E-STO-0303']", "'E-ROB-0210', 'E-STO-0303']"],
  'errors-unlisted-rob-inspect': ['84-ops-services.js', "'E-ROB-0210', 'E-ROB-0215'], refs: [REF.rob]", "'E-ROB-0210'], refs: [REF.rob]"],
  'errors-unlisted-com-receive': ['84-ops-services.js', "'E-COM-0606', 'E-COM-0609'], refs", "'E-COM-0606'], refs"],
  'receive-fraction-weak': ['84-ops-services.js', 'res.fraction >= 1 - 1e-9 ? null', 'res.fraction !== undefined ? null'],
  'receive-fraction-shape': ['84-ops-services.js', 'res.fraction >= 1 - 1e-9 ? null', '(res.fraction || {}).v >= 1 - 1e-9 ? null'],
  'receive-proof-off': ['84-ops-services.js', 'return rec && O.records.get(rec) && res.fraction >= 1 - 1e-9 ? null', 'return true ? null'],
  'receive-record-unchecked': ['84-ops-services.js', 'rec && O.records.get(rec) && res.fraction >= 1 - 1e-9 ? null', 'rec && res.fraction >= 1 - 1e-9 ? null'],
  'replace-proof-weak': ['84-ops-services.js', 'return m && S.modules[m] && S.modules[m].stock === stock ? null', 'return m ? null'],
  'inspect-proof-weak': ['84-ops-services.js', 'return rec && O.records.get(rec) ? null : { code: \'E-ROB-0215\', detail: \'the job program ended, but no inspection', 'return true ? null : { code: \'E-ROB-0215\', detail: \'the job program ended, but no inspection'],
  'inspect-record-unchecked': ['84-ops-services.js', 'return rec && O.records.get(rec) ? null : { code: \'E-ROB-0215\'', 'return rec ? null : { code: \'E-ROB-0215\''],
  'fab-proof-weak': ['84-ops-services.js', 'return outs.length >= n && outs.every((id) => !!S.stock[id]) ? null', 'return true ? null'],
};
// Note: RC17-carry-8 / RC17-regress-2 mutants are killed by the last two segments only, so those runs skip the long order scenario (about a third of the cost).
const PROOFS_ONLY = new Set(['receive-fraction-weak', 'receive-fraction-shape', 'receive-proof-off', 'receive-record-unchecked', 'replace-proof-weak', 'inspect-proof-weak', 'inspect-record-unchecked', 'errors-unlisted-rob-replace', 'errors-unlisted-rob-inspect', 'errors-unlisted-com-receive']);
const BASELINE_REF = 'dfabf6d';
const REC = 'records.log.comms_rx';

async function scenario(dir, fast) {
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  const J = (c) => JSON.parse(ev('JSON.stringify(' + c + ') || "null"'));
  const call = (dev, m, a, term) => J(`(() => { const x = H.ops.dispatch.call(${JSON.stringify(dev)}, ${JSON.stringify(m)}, ${JSON.stringify(a)}, { terminal: ${JSON.stringify(term)} }); return { ok: x.ok, id: x.op && x.op.id, status: x.op && x.op.status }; })()`);
  const op = (id) => J(`(() => { const o = H.ops.op.get(${JSON.stringify(id)}); return o ? { status: o.status, code: o.error && o.error.code, note: o.note, result: o.result } : null; })()`);
  // Note: copies at a destination are read from the record itself (the copy operation result), never from campaign bookkeeping.
  const copiesAt = (rec, dst) => J(`(H.ops.records.get(${JSON.stringify(rec)}).copies || []).filter((c) => c.store === ${JSON.stringify(dst)} && c.ok !== false).length`);
  const qty = (id) => J(`H.ops.stores.item(${JSON.stringify(id)}).qty`);
  const KIT = 'stores.kit.link_board_cl2', COPY_T = 'term.computers.prog', FAB_T = 'term.robotics.prog';
  try {
    await w.init(); await w.jump(60);
    if (!fast) {

    // ---- RC16-g4b-5: an edited record_copy_job that ends without write_copy must not complete or count the copy
    const SRC = 'store.ops_servers', DST = 'store.havend';
    const hasCopy = () => J(`(H.ops.records.get(${JSON.stringify(REC)}).copies || []).some((c) => c.store === ${JSON.stringify(DST)} && c.ok !== false)`);
    ok('precondition: ' + SRC + ' holds ' + REC + ' and ' + DST + ' holds no copy yet', hasCopy() === false && J(`(H.ops.records.get(${JSON.stringify(REC)}).copies || []).some((c) => c.store === ${JSON.stringify(SRC)})`) === true);
    const prog = J(`H.ops.prog.get('record_copy_job').active.text`);
    const lazy = prog.replace(/010  store\.write_copy[^\n]*\n\s*020  WAIT  copy\.done/, '010  LOG "copy skipped"');
    ok('the edited program differs from the installed one', lazy !== prog, lazy.length);
    const sv = J(`(() => { const r = H.ops.prog.save('record_copy_job', ${JSON.stringify(lazy)}, ${JSON.stringify(COPY_T)}); return { ok: r.ok, installed: r.installed, d: (r.diags || []).map((x) => x.msg) }; })()`);
    ok('the edited record_copy_job installs', sv.ok && sv.installed, sv);
    const c1 = call(SRC, 'copy_record', { record: REC, destination: DST }, COPY_T);
    await w.jump(90);
    const o1 = op(c1.id);
    ok('copy_record is accepted by the installed binding', c1.ok, c1);
    ok('RC16-g4b-5: a copy program that never writes leaves no copy at the destination', hasCopy() === false);
    ok('RC16-g4b-5: its request is reported failed with E-REC-0705, not done', o1 && o1.status === 'failed' && o1.code === 'E-REC-0705', o1);
    ok('RC16-g4b-5: the failed request leaves no copy at the destination (copy count 0)', copiesAt(REC, DST) === 0, copiesAt(REC, DST));
    J(`H.ops.prog.save('record_copy_job', ${JSON.stringify(prog)}, ${JSON.stringify(COPY_T)}).ok`);
    const c2 = call(SRC, 'copy_record', { record: REC, destination: DST }, COPY_T);
    await w.jump(90);
    const o2 = op(c2.id);
    ok('GREEN control: the installed record_copy_job writes the copy and the request is done', hasCopy() === true && o2 && o2.status === 'done', [hasCopy(), o2]);
    ok('GREEN control: exactly that one copy exists at the destination', copiesAt(REC, DST) === 1, copiesAt(REC, DST));

    // ---- happy path of an order: kit and feedstock consumed, one stocked unit or one documented QA failure, both consistent with the beat
    const kit0 = qty(KIT);
    const f1 = call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    ok('fabricate CL-2 x1 is accepted', f1.ok, f1);
    await w.jump(160 * 60 + 600);
    const fo = op(f1.id);
    const outs = (fo && fo.result && fo.result.outputs) || [];
    ok('the order ended (done, or failed on its acceptance test)', fo && (fo.status === 'done' || (fo.status === 'failed' && fo.code === 'E-FAB-0506')), fo);
    ok('the CL-2 kit was consumed once, never below zero', qty(KIT) === kit0 - 1 && qty(KIT) >= 0, [kit0, qty(KIT)]);
    if (fo && fo.status === 'done') {
      ok('a done order lists its output and that stock record exists with quantity 1', outs.length === 1 && qty(outs[0]) === 1, outs);
      ok('a done order result names its stocked output (the physical result, no campaign flag)', outs.length === 1 && qty(outs[0]) >= 1, outs);
    } else {
      ok('a QA-failed order stocks nothing (its result lists no output)', outs.length === 0, outs);
    }

    // ---- RC16-g4b-5 (fabrication): an edited fabrication_order that ends without building must not complete or count an order
    const kitB = qty(KIT);
    const fprog = J(`H.ops.prog.get('fabrication_order').active.text`);
    const flazy = fprog.replace(/\n  050  printer\.build[^\n]*/, '\n  050  LOG "build skipped"').replace(/\n  060  WAIT UNTIL[^\n]*/, '').replace(/\n  110  WAIT  build\.done/, '');
    ok('the edited fabrication_order differs and has no build step', flazy !== fprog && !/printer\.build/.test(flazy), flazy.length);
    const fsv = J(`(() => { const r = H.ops.prog.save('fabrication_order', ${JSON.stringify(flazy)}, ${JSON.stringify(FAB_T)}); return { ok: r.ok, installed: r.installed, d: (r.diags || []).map((x) => x.msg) }; })()`);
    ok('the edited fabrication_order installs', fsv.ok && fsv.installed, fsv);
    const f2 = call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    await w.jump(300);
    const fo2 = op(f2.id);
    ok('RC16-g4b-5: an order program that never builds is reported failed with E-FAB-0509, not done', f2.ok && fo2 && fo2.status === 'failed' && fo2.code === 'E-FAB-0509', fo2);
    ok('RC16-g4b-5: the failed order lists no output and no kit was consumed', !((fo2 && fo2.result && fo2.result.outputs) || []).length && qty(KIT) === kitB, [qty(KIT), kitB]);
    J(`H.ops.prog.save('fabrication_order', ${JSON.stringify(fprog)}, ${JSON.stringify(FAB_T)}).ok`);

    // ---- RC16-g4b-7: a unit never starts on stock another order has reserved
    const free = qty(KIT);
    const ORD_A = 'OP-ORDER-A';
    const a = call('fab.printer_a', 'reserve_inputs', { job: 'fab.jobs.link_module_cl2', quantity: Math.max(1, free), order: ORD_A }, FAB_T);
    ok('order A reserves every remaining kit', a.ok && op(a.id).status === 'done', [a, op(a.id)]);
    const b = call('fab.printer_a', 'build', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    await w.jump(300);
    const ob = op(b.id);
    ok('RC16-g4b-7: a build with no reservation of its own does not start on reserved kits (E-FAB-0502)', ob && ob.status === 'failed' && ob.code === 'E-FAB-0502', ob);
    ok('RC16-g4b-7: the kit quantity is untouched and never negative', qty(KIT) === free && qty(KIT) >= 0, [free, qty(KIT)]);
    ok('RC16-g4b-7: no extra output record exists yet after the refused build', J(`H.ops.stores.search('CLM-2').map((i) => i.id).filter((id) => /^stores\\.fab\\./.test(id))`).length === outs.length, outs);
    const kb = J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`);
    ok('the reservation of order A is intact after the refused build', JSON.stringify(kb).includes(ORD_A), kb);

    // Note: RC17-regress-3: reserve_inputs then build without any order id use one holder key, so the build draws its own reservation
    const rel = call('fab.printer_a', 'release_inputs', { job: 'fab.jobs.link_module_cl2', quantity: 1, order: ORD_A }, FAB_T);
    ok('order A releases its reservation', rel.ok && op(rel.id).status === 'done' && !JSON.stringify(J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`)).includes(ORD_A), [op(rel.id), J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`)]);
    const kit1 = qty(KIT);
    const r1 = call('fab.printer_a', 'reserve_inputs', { job: 'fab.jobs.link_module_cl2', quantity: Math.max(1, kit1) }, FAB_T);
    ok('a program without an order reserves every remaining kit (stock exactly covers the reservation)', r1.ok && op(r1.id).status === 'done', [r1, op(r1.id)]);
    const b1 = call('fab.printer_a', 'build', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    await w.jump(300);
    const ob1 = op(b1.id);
    ok('RC17-regress-3: build after its own order-less reserve_inputs is not refused (no E-FAB-0502)', b1.ok && ob1 && ob1.code !== 'E-FAB-0502' && ob1.status !== 'failed', ob1);
    const rv = J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`);
    ok('RC17-regress-3: that build drew one kit from its own reservation (the reservation shrank, no stale reservation of another holder)', qty(KIT) === kit1 - 1 && (kit1 === 1 ? !(rv || []).length : JSON.stringify(rv).includes('"qty":' + (kit1 - 1))), [kit1, qty(KIT), rv]);
    const rl2 = call('fab.printer_a', 'release_inputs', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    ok('RC17-regress-3: an order-less release_inputs frees the order-less reservation', rl2.ok && op(rl2.id).status === 'done' && (J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`) || []).length === 0, [op(rl2.id), J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`)]);
    }
    // Note: RC17-carry-8: RECEIVE and robot proofs, called through the public entryProven with a prepared entry (an end-to-end reception is covered by the reception checks, not here)
    const proven = (event, args, result) => J(`(() => { const sv = H.ops.services, S = sv.state(), id = 'OP-PROOF-PROBE'; S.entry[id] = { event: ${JSON.stringify(event)}, facts: { result: ${JSON.stringify(result)} } }; try { return sv.entryProven({ id, status: 'done', args: ${JSON.stringify(args)} }); } finally { delete S.entry[id]; } })()`);
    const PKG = REC; // Note: any existing record id stands for the stored package or inspection record.
    ok('RECEIVE GREEN: a complete package record (fraction 1) is proven', proven('RECEIVE', {}, { record: PKG, receivedMB: 4, fraction: 1 }) === true);
    ok('RECEIVE RED: a partial package (fraction 0.6) is not proven', proven('RECEIVE', {}, { record: PKG, fraction: 0.6 }) === false);
    ok('RECEIVE RED: a complete fraction without a stored record is not proven', proven('RECEIVE', {}, { record: null, fraction: 1 }) === false);
    ok('RECEIVE RED: a record id that does not exist is not proven', proven('RECEIVE', {}, { record: 'records.none.nothing', fraction: 1 }) === false);
    ok('RECEIVE RED: a result without the fraction field is not proven', proven('RECEIVE', {}, { record: PKG }) === false);
    ok('RECEIVE RED: no result at all is not proven', proven('RECEIVE', {}, null) === false);
    ok('INSPECT_EQUIPMENT GREEN: an existing inspection record is proven', proven('INSPECT_EQUIPMENT', {}, { record: PKG }) === true);
    ok('INSPECT_EQUIPMENT RED: no record in the result is not proven', proven('INSPECT_EQUIPMENT', {}, {}) === false);
    ok('INSPECT_EQUIPMENT RED: a record that does not exist is not proven', proven('INSPECT_EQUIPMENT', {}, { record: 'records.none.nothing' }) === false);
    const rep = J(`(() => {
      const sv = H.ops.services, S = sv.state(), sid = Object.keys(sv.SLOTS).find((k) => S.slots[k] && S.slots[k].installed && S.modules[S.slots[k].installed]);
      if (!sid) return null;
      const m = S.modules[S.slots[sid].installed], keep = m.stock, id = 'OP-PROOF-PROBE', STK = 'stores.probe.spare';
      const run = (args) => { S.entry[id] = { event: 'REPLACE_MODULE', facts: {} }; try { return sv.entryProven({ id, status: 'done', args }); } finally { delete S.entry[id]; } };
      try { m.stock = STK; return { green: run({ target: sid, replacement: STK }), other: run({ target: sid, replacement: 'stores.probe.other' }), noSlot: run({ target: 'slots.none', replacement: STK }) }; } finally { m.stock = keep; }
    })()`);
    ok('a slot with an installed module exists for the REPLACE_MODULE probe', !!rep, rep);
    ok('REPLACE_MODULE GREEN: the replacement stock is installed in the target slot', rep && rep.green === true, rep);
    ok('REPLACE_MODULE RED: another stock item installed there is not proven', rep && rep.other === false, rep);
    ok('REPLACE_MODULE RED: an unknown slot is not proven', rep && rep.noSlot === false, rep);

    // Note: RC17-regress-2 (class, E-014): every code ENTRY_PROOF can raise is listed in the `errors` of the op member it gates
    const svcSrc = fs.readFileSync(path.join(dir, '84-ops-services.js'), 'utf8');
    const blk = svcSrc.slice(svcSrc.indexOf('const ENTRY_PROOF = {'), svcSrc.indexOf('\n  };', svcSrc.indexOf('const ENTRY_PROOF = {')));
    const parts = blk.split(/\n    ([A-Z_]+)\(/).slice(1);
    const proofs = {};
    for (let i = 0; i < parts.length; i += 2) proofs[parts[i]] = [...new Set([...parts[i + 1].matchAll(/code: '(E-[A-Z]{3}-\d{4})'/g)].map((m) => m[1]))];
    ok('the source scan finds the five entry proofs with at least one code each', Object.keys(proofs).length >= 5 && Object.values(proofs).every((c) => c.length > 0), proofs);
    for (const [ev, codes] of Object.entries(proofs)) {
      const mem = ev.toLowerCase();
      const owners = J(`H.ops.catalog.list().filter((d) => d.members && d.members[${JSON.stringify(mem)}] && d.members[${JSON.stringify(mem)}].kind === 'op').map((d) => ({ code: d.code, errors: d.members[${JSON.stringify(mem)}].errors || [] }))`);
      ok('RC17-regress-2: ' + ev + ' gates exactly one op member ' + mem, owners.length === 1, owners);
      const miss = codes.filter((c) => !owners.some((x) => x.errors.includes(c)));
      ok('RC17-regress-2: every code ' + ev + ' raises (' + codes.join(', ') + ') is listed in ' + (owners[0] ? owners[0].code : '?') + '.' + mem + ' errors', miss.length === 0, miss);
    }
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
}

const BASELINE = process.argv.includes('--baseline');
if (MUT) {
  // Note: a crash or a stale anchor is exit 2 via the lib; only a failed check kills the mutant.
  runMutant(MUT, Object.keys(PATCH), () => {
    const [file, from, to] = PATCH[MUT];
    return withMutantDir({ edits: [[file, from, to]], prefix: 'entry-proof' }, async (dir) => { await scenario(dir, PROOFS_ONLY.has(MUT) && !process.env.ENTRY_FULL); return { failed, detail: firstFail }; });
  });
} else if (BASELINE) {
  // Note: RED comparison: the pre-repair 84/94 files come from the pinned commit, never from HEAD.
  withMutantDir({ edits: [], prefix: 'entry-proof' }, async (dir) => {
    for (const f of ['84-ops-services.js']) fs.writeFileSync(path.join(dir, f), require('node:child_process').execFileSync('git', ['show', BASELINE_REF + ':public/endurance/js/' + f], { cwd: path.join(__dirname, '..'), maxBuffer: 1 << 28 }));
    await scenario(dir, false);
  }).then(() => process.exit(failed ? 1 : 0), (e) => { console.error(e.stack); console.log('FAIL baseline run crashed: ' + String(e && e.message).slice(0, 160)); process.exit(1); });
} else {
  scenario(JS, false).then(() => process.exit(failed ? 1 : 0), (e) => { console.error(e.stack); process.exit(2); });
}
