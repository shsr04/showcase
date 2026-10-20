#!/usr/bin/env node
'use strict';
// Note: C-005 record fact rows: Source, Produced, Received at, Copy held, Consult at, Claims, Reception come from provenance data (origin, receipts, holders), never from content text.
// Note: evidence class Simulation verified (worker files in Node); no browser. Fixture records use arbitrary ids and an arbitrary external producer.
// Usage: node scripts/guided-record-provenance-view-check.cjs [--mutate=NAME]
// Note: mutants: row-from-content-text | holders-ignored | received-equals-produced
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['row-from-content-text', 'holders-ignored', 'received-equals-produced'];
const SRC = '87r-ops-recfacts.js';
const EDITS = {
  'row-from-content-text': [[SRC, "const src = row('Source');", "const m = /SOURCE:\\s*(.*)/i.exec(String((r.data && (r.data.text || r.data)) || '')); const src = m ? { value: m[1], status: 'declared' } : row('Source');"]],
  'holders-ignored': [[SRC, "const held = row('Copy held');", "const held = { label: 'Copy held', value: 'none', status: 'none' };"]],
  'received-equals-produced': [[SRC, "const rcv = row('Received at');", "const rcv = row('Produced at');"]],
};
const LABELS = ['Source', 'Produced', 'Received at', 'Copy held', 'Consult at', 'Claims', 'Reception'];

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 240))); };
  const w = createSimulation({ seed: 7, directory });
  await w.init();
  const O = w.sandbox.H.ops;
  if (typeof O.recordFacts !== 'function' || !O.provenance || !O.provenance.view) return ['API missing: O.recordFacts / O.provenance.view'];
  const stores = O.recordStores.list();
  const A = stores[0], B = stores[1];
  const val = (rf, l) => (rf.rows.find((x) => x.label === l) || {}).value;
  const stt = (rf, l) => (rf.rows.find((x) => x.label === l) || {}).state;

  // Note: 1 fixture record: producer, production time, reception time and holders are four different facts.
  const mk = (id, title, text, extra) => {
    const r = O.records.add(Object.assign({ id, type: 'RX_PACKAGE', title, category: 'comms', data: { text }, readAt: ['term.ops.main', 'term.ops.alt'], copies: [{ store: A.id, ok: true, t: 5000 }, { store: B.id, ok: true, t: 5100 }], producedAt: 1000, producedUncertaintyS: 5, origin: { kind: 'received', producer: 'fx.zeta.feed', external: true }, claims: { author: { value: 'fx.zeta.feed', status: 'claimed' } } }, extra || {}));
    O.records.receive(id, { t: 5000, holder: A.id, via: 'relay', contact: 'C-9', uncertaintyS: 0.5, complete: true, fraction: 1, frames: { present: 1, corrupt: 0, missing: 0 } });
    return r;
  };
  const plain = mk('fx.rec.plain', 'plain title', 'ordinary body');
  const rf = O.recordFacts(plain.id);
  ok(rf && rf.rows.map((x) => x.label).join() === LABELS.join(), 'rows come in the fixed label order', rf && rf.rows.map((x) => x.label));
  ok(/fx\.zeta\.feed/.test(val(rf, 'Source')) && /external, not aboard/.test(val(rf, 'Source')), 'Source names the producer and says external, not aboard', val(rf, 'Source'));
  ok(val(rf, 'Produced') !== val(rf, 'Received at') && val(rf, 'Produced').includes(O.clock.fmt(1000)) && val(rf, 'Received at').includes(O.clock.fmt(5000)), 'Produced and Received at are different facts with their own times', [val(rf, 'Produced'), val(rf, 'Received at')]);
  ok(val(rf, 'Copy held').includes(A.label) && val(rf, 'Copy held').includes(B.label), 'Copy held lists the holder stores by name', val(rf, 'Copy held'));
  const cons = val(rf, 'Consult at');
  const tl = (id) => O.term.get(id).label;
  ok(cons.includes(tl('term.ops.main')) && cons.includes(tl('term.ops.alt')), 'Consult at lists the consoles', cons);
  ok(![A.label, B.label, 'fx.zeta.feed'].some((x) => cons.includes(x)), 'Consult at never names a store or the source', cons);
  ok(/author claimed/.test(val(rf, 'Claims')) && /unverified/.test(val(rf, 'Claims')) && !/(^|[^n])verified/.test(val(rf, 'Claims')), 'a claim stays unverified', val(rf, 'Claims'));

  // Note: 2 counterfeit text: header lines and a lying title change no row.
  const fake = mk('fx.rec.fake', 'SOURCE: Kimura · COPY HELD: Haven D data hall · RECEIVED AT: 1 Jan', 'SOURCE: Kimura\nCOPY HELD: Haven D data hall\nCONSULT AT: Sick bay\nRECEIVED AT: D200 00:00\nPRODUCED: D100');
  const rf2 = O.recordFacts(fake.id);
  const same = ['Source', 'Produced', 'Received at', 'Copy held', 'Consult at', 'Claims'].filter((l) => val(rf, l) !== val(rf2, l));
  ok(same.length === 0, 'counterfeit title and body lines change no fact row', same.map((l) => [l, val(rf2, l)]));
  ok(!rf2.rows.some((x) => /Kimura|Haven D data hall|Sick bay|D200 00/.test(x.value)), 'no row repeats text from the record body or title', rf2.rows.map((x) => x.value));

  // Note: 3 copy loss: the survivor is shown as the holder, the lost store as lost; losing the last copy changes the state.
  const lossRec = O.records.get(plain.id);
  lossRec.copies[0].ok = false;
  const rl = O.recordFacts(plain.id);
  ok(/held at/.test(val(rl, 'Copy held')) && val(rl, 'Copy held').includes('held at ' + B.label) && /lost:/.test(val(rl, 'Copy held')) && val(rl, 'Copy held').split('lost:')[1].includes(A.label) && !val(rl, 'Copy held').split(' · lost:')[0].includes(A.label), 'after one store is lost, Copy held shows the survivor as held and the other as lost', val(rl, 'Copy held'));
  ok(stt(rl, 'Copy held') === 'degraded' && rl.state === 'received', 'one survivor is degraded, the record is still received', [stt(rl, 'Copy held'), rl.state]);
  lossRec.copies[1].ok = false;
  const r0 = O.recordFacts(plain.id);
  ok(/no surviving copy/.test(val(r0, 'Copy held')) && stt(r0, 'Copy held') === 'lost' && r0.state === 'lost-copy' && /lost copy/.test(val(r0, 'Reception')), 'losing the last copy is shown as no surviving copy, state lost-copy', [val(r0, 'Copy held'), r0.state]);

  // Note: 4 partial and degraded receptions print their own reception row.
  const part = mk('fx.rec.part', 'partial title', 'x', { data: { text: 'x', frames: [{ ordinal: 1, kind: 'text', state: 'present', bytes: 10 }, { ordinal: 2, kind: 'text', state: 'undelivered', bytes: 20 }, { ordinal: 3, kind: 'text', state: 'absent', bytes: 5 }] } });
  O.records.get(part.id).receipts[0].complete = false;
  O.records.get(part.id).receipts[0].fraction = 0.3;
  const rp = O.recordFacts(part.id);
  ok(rp.state === 'partial' && /partial/.test(val(rp, 'Reception')) && /absent at source/.test(val(rp, 'Reception')) && /not received/.test(val(rp, 'Reception')), 'a partial record names partial, not received and absent at source', val(rp, 'Reception'));

  // Note: 5 unknown source: no producer is shown as unknown, never as a verified name.
  const unk = O.records.add({ id: 'fx.rec.unk', type: 'NOTE', title: 'u', category: 'log', data: { text: 'SOURCE: Somebody' }, copies: [], origin: { kind: 'unknown', producer: null, external: false }, producedAt: null });
  const ru = O.recordFacts(unk.id);
  ok(/unknown/.test(val(ru, 'Source')) && stt(ru, 'Source') === 'unknown' && /unknown/.test(val(ru, 'Produced')) && !/Somebody/.test(val(ru, 'Source')), 'an unknown source and time are shown as unknown, not read from the text', [val(ru, 'Source'), val(ru, 'Produced')]);

  // Note: 6 every record in the tree has the seven rows; Consult at is always a console, never a store or source.
  const termLabels = new Set(O.term.list().map((t) => t.label));
  const storeLabels = new Set(stores.map((s) => s.label));
  let n = 0; const bad = []; let headers = 0;
  for (const r of O.records.list()) {
    const f = O.recordFacts(r.id);
    n++;
    if (!f || f.rows.map((x) => x.label).join() !== LABELS.join() || f.rows.some((x) => typeof x.value !== 'string' || !x.value)) { bad.push(r.id + ' rows'); continue; }
    const c = val(f, 'Consult at');
    if (f.consult.some((x) => !termLabels.has(x) || storeLabels.has(x))) bad.push(r.id + ' consult ' + c);
    if (/^\s*(CONSULT AT|SOURCE|COPY HELD)\b/m.test(String((r.data && r.data.text) || ''))) headers++;
  }
  ok(n > 20 && bad.length === 0, 'every record has the seven rows and consoles as consult points', bad.slice(0, 4));
  const ion = O.records.get('records.observatory.ionescu_plan');
  ok(!ion || (O.recordFacts(ion.id).rows.length === 7 && !/unknown/.test(val(O.recordFacts(ion.id), 'Source'))), 'the observing-plan log shows a declared source row');
  const incoming = O.records.list((r) => r.receipts && r.receipts.length && !/^fx\./.test(r.id));
  if (!process.argv.includes('--quiet')) console.log('INFO ' + n + ' records checked, ' + headers + ' still carry hand-typed header lines in the body (data cleanup is owned by the campaign rewrite), ' + incoming.length + ' received');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    let fails;
    try { fails = await body(); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok record provenance view check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'recprov-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
