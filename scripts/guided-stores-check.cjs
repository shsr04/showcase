#!/usr/bin/env node
// Note: H4a stores check: search terms, item-view fields, selection is read-only, E-STO-0303 observation (candidate simulation, no browser).
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
let failed = 0;
const ok = (name, cond, info) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' ' + JSON.stringify(info))); };
(async () => {
  const w = createSimulation({ seed: 731 });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  try {
    await w.init(); await w.jump(301);
    const ids = ['stores.service_link_module_b', 'stores.locker_c.link_09', 'stores.locker_a.link_03', 'stores.locker_d.link_11', 'stores.vault.link_cl2_spare'];
    const S = (q) => ev(`H.ops.stores.search(${JSON.stringify(q)}).map(i => i.id)`);
    for (const q of ['control link', 'CL-2', 'cl2', 'link module']) ok('search "' + q + '" finds CL-2 modules', ids.every((id) => S(q).includes(id)), S(q));
    ok('search "CL-2" excludes legacy CL-1', !S('CL-2').includes('stores.link_module_cl1_04'), S('CL-2'));
    for (const id of ids) ok('search by id ' + id, S(id).includes(id));
    const it = ev(`H.ops.stores.item('stores.service_link_module_b')`);
    ok('item: compatibility', it.compatibility.class === 'CL-2' && it.compatibility.connector === 'SC-12' && /service_connection_b/.test(it.compatibility.for), it.compatibility);
    ok('item: qty, locker and consultation terminal separate', it.qty === 1 && it.lockerLabel === 'locker B' && it.consult && it.consult.terminal === 'term.stores.vault' && it.consult.label !== it.lockerLabel, [it.qty, it.lockerLabel, it.consult]);
    ok('item: test result and date are records', it.lastTest && it.lastTest.kind === 'record' && /test passed/.test(it.lastTest.result) && it.lastTest.when, it.lastTest);
    ok('item: reservation list present, no failures before observation', Array.isArray(it.reservation) && it.retrievalFailures.length === 0);
    const before = JSON.stringify(ids.map((id) => ev(`(({qty, reservation}) => ({qty, reservation}))(H.ops.stores.item('${id}'))`)));
    for (const id of ids) { S(id); ev(`H.ops.stores.item('${id}')`); }
    ok('selection/search never changes qty or reservations', JSON.stringify(ids.map((id) => ev(`(({qty, reservation}) => ({qty, reservation}))(H.ops.stores.item('${id}'))`))) === before);
    const link3 = () => ev(`H.ops.stores.item('stores.locker_a.link_03')`);
    ok('link_03 shows recorded qty 1 and no failure before the retrieval', link3().qty === 1 && link3().retrievalFailures.length === 0, link3().retrievalFailures);
    await w.jump(2000);
    const f = link3().retrievalFailures;
    ok('after E-STO-0303: failure names requested stock, recorded 1, corrected 0', f.length === 1 && f[0].requested === 1 && f[0].recordedBefore === 1 && f[0].correctedTo === 0 && link3().qty === 0, f);
    ok('failure carries op/job identity', f[0] && f[0].op && /^OP-/.test(f[0].op), f[0]);
    ok('other stock untouched by the failure', ev(`H.ops.stores.item('stores.locker_c.link_09')`).retrievalFailures.length === 0);
    // Note: persistence through the services snapshot.
    const snap = await w.serialize();
    ok('retrievalFailures persisted in the save', JSON.stringify(snap).includes('"retrievalFailures"'));
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
