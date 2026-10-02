#!/usr/bin/env node
'use strict';
// Note: RC16-g4b-5/-7 check: an entry op counts only with its physical result (destination copy, stocked output); a fabrication unit never starts on kits or feedstock another order has reserved (candidate simulation, no browser).
// Usage: node scripts/guided-entry-proof-check.cjs [--mutate=NAME | --baseline] ; mutants run the same scenario against a patched copy of the JS directory and must exit 1.
// Mutants: kit-check-off, free-ignores-reservations, settle-proof-off, copy-proof-weak, fab-proof-weak.
// Note: scenario order matters: copy proof (edited record_copy_job), happy-path CL-2 order, then a direct build against another order's reservation.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
const MUT = ((process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9)) || null;
let failed = 0;
const ok = (name, cond, info) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info))); };
// Note: each mutant is one exact-string edit; a missing anchor is a crash (exit 2), never a silent pass.
const PATCH = {
  'kit-check-off': ['84-ops-services.js', 'const kitShort = J.inputs.find((x) => fabFree(x.stock, fj.order) + 1e-9 < x.qty);', 'const kitShort = null;'],
  'free-ignores-reservations': ['84-ops-services.js', "st.reservations.filter((r) => r.state === 'reserved' && r.job !== order)", "st.reservations.filter((r) => false && r.job !== order)"],
  'settle-proof-off': ['84-ops-services.js', "const miss = run.status === 'done' ? entryProofMiss(o, e) : null;", 'const miss = null;'],
  'copy-proof-weak': ['84-ops-services.js', "(r.copies || []).some((c) => c.store === dest && c.ok !== false) ? null", "(r.copies || []).length > 0 ? null"],
  'fab-proof-weak': ['84-ops-services.js', 'return outs.length >= n && outs.every((id) => !!S.stock[id]) ? null', 'return true ? null'],
};
// Note: --baseline runs against the committed 84/94 files (git show HEAD), only for a RED comparison before the repair is committed.
function patchedDir() {
  if (process.argv.includes('--baseline')) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-proof-'));
    for (const f of fs.readdirSync(JS)) fs.copyFileSync(path.join(JS, f), path.join(dir, f));
    for (const f of ['84-ops-services.js', '94-ops-campaign.js']) fs.writeFileSync(path.join(dir, f), require('node:child_process').execFileSync('git', ['show', 'HEAD:public/endurance/js/' + f], { cwd: path.join(__dirname, '..'), maxBuffer: 1 << 28 }));
    return dir;
  }
  if (!MUT) return JS;
  if (!PATCH[MUT]) { console.error('unknown mutant ' + MUT); process.exit(2); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-proof-'));
  for (const f of fs.readdirSync(JS)) fs.copyFileSync(path.join(JS, f), path.join(dir, f));
  const [file, from, to] = PATCH[MUT];
  const src = fs.readFileSync(path.join(dir, file), 'utf8');
  if (src.split(from).length !== 2) { console.error('mutant anchor not found exactly once: ' + MUT); process.exit(2); }
  fs.writeFileSync(path.join(dir, file), src.replace(from, () => to));
  return dir;
}

(async () => {
  const dir = patchedDir();
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  const J = (c) => JSON.parse(ev('JSON.stringify(' + c + ') || "null"'));
  const call = (dev, m, a, term) => J(`(() => { const x = H.ops.dispatch.call(${JSON.stringify(dev)}, ${JSON.stringify(m)}, ${JSON.stringify(a)}, { terminal: ${JSON.stringify(term)} }); return { ok: x.ok, id: x.op && x.op.id, status: x.op && x.op.status }; })()`);
  const op = (id) => J(`(() => { const o = H.ops.op.get(${JSON.stringify(id)}); return o ? { status: o.status, code: o.error && o.error.code, note: o.note, result: o.result } : null; })()`);
  const flags = () => J('H.ops.campaign.state().flags');
  const qty = (id) => J(`H.ops.stores.item(${JSON.stringify(id)}).qty`);
  const KIT = 'stores.kit.link_board_cl2', COPY_T = 'term.computers.prog', FAB_T = 'term.robotics.prog';
  try {
    await w.init(); await w.jump(60);

    // ---- RC16-g4b-5: an edited record_copy_job that ends without write_copy must not complete or count the copy
    const REC = 'records.log.comms_rx', SRC = 'store.ops_servers', DST = 'store.havend';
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
    ok('RC16-g4b-5: the campaign counts no copy for it (flags.copied unset)', !flags().copied, flags());
    J(`H.ops.prog.save('record_copy_job', ${JSON.stringify(prog)}, ${JSON.stringify(COPY_T)}).ok`);
    const c2 = call(SRC, 'copy_record', { record: REC, destination: DST }, COPY_T);
    await w.jump(90);
    const o2 = op(c2.id);
    ok('GREEN control: the installed record_copy_job writes the copy and the request is done', hasCopy() === true && o2 && o2.status === 'done', [hasCopy(), o2]);
    ok('GREEN control: the campaign counts exactly that one copy', flags().copied === 1, flags());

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
      ok('a done order marks the fabrication beat flag from that output', typeof flags().fabDone === 'number', flags());
    } else {
      ok('a QA-failed order stocks nothing and leaves the fabrication beat flag unset', outs.length === 0 && flags().fabDone === undefined, [outs, flags()]);
    }

    // ---- RC16-g4b-5 (fabrication): an edited fabrication_order that ends without building must not complete or count an order
    const fabDone0 = flags().fabDone, kitB = qty(KIT);
    const fprog = J(`H.ops.prog.get('fabrication_order').active.text`);
    const flazy = fprog.replace(/\n  050  printer\.build[^\n]*/, '\n  050  LOG "build skipped"').replace(/\n  060  WAIT UNTIL[^\n]*/, '').replace(/\n  110  WAIT  build\.done/, '');
    ok('the edited fabrication_order differs and has no build step', flazy !== fprog && !/printer\.build/.test(flazy), flazy.length);
    const fsv = J(`(() => { const r = H.ops.prog.save('fabrication_order', ${JSON.stringify(flazy)}, ${JSON.stringify(FAB_T)}); return { ok: r.ok, installed: r.installed, d: (r.diags || []).map((x) => x.msg) }; })()`);
    ok('the edited fabrication_order installs', fsv.ok && fsv.installed, fsv);
    const f2 = call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    await w.jump(300);
    const fo2 = op(f2.id);
    ok('RC16-g4b-5: an order program that never builds is reported failed with E-FAB-0509, not done', f2.ok && fo2 && fo2.status === 'failed' && fo2.code === 'E-FAB-0509', fo2);
    ok('RC16-g4b-5: the fabrication beat flag is unchanged by it and no kit was consumed', flags().fabDone === fabDone0 && qty(KIT) === kitB, [flags().fabDone, fabDone0, qty(KIT), kitB]);
    J(`H.ops.prog.save('fabrication_order', ${JSON.stringify(fprog)}, ${JSON.stringify(FAB_T)}).ok`);

    // ---- RC16-g4b-7: a unit never starts on stock another order has reserved
    const free = qty(KIT);
    const a = call('fab.printer_a', 'reserve_inputs', { job: 'fab.jobs.link_module_cl2', quantity: Math.max(1, free) }, FAB_T);
    ok('order A reserves every remaining kit', a.ok && op(a.id).status === 'done', [a, op(a.id)]);
    const b = call('fab.printer_a', 'build', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, FAB_T);
    await w.jump(300);
    const ob = op(b.id);
    ok('RC16-g4b-7: a build with no reservation of its own does not start on reserved kits (E-FAB-0502)', ob && ob.status === 'failed' && ob.code === 'E-FAB-0502', ob);
    ok('RC16-g4b-7: the kit quantity is untouched and never negative', qty(KIT) === free && qty(KIT) >= 0, [free, qty(KIT)]);
    ok('RC16-g4b-7: no extra output record exists yet after the refused build', J(`H.ops.stores.search('CLM-2').map((i) => i.id).filter((id) => /^stores\\.fab\\./.test(id))`).length === outs.length, outs);
    const kb = J(`H.ops.stores.item(${JSON.stringify(KIT)}).reservation`);
    ok('the reservation of order A is intact after the refused build', JSON.stringify(kb).includes(a.id), kb);
  } finally { w.close(); if (dir !== JS) fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
  if (failed && MUT) console.log('MUTANT-KILLED ' + MUT + ': ' + failed + ' assertion(s) failed'); // Note: runner kill marker (lib/mutate.cjs contract).
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(2); });
