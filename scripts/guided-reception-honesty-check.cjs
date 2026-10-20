#!/usr/bin/env node
'use strict';
// Note: C-006 AC1 / A20 check: a missed contact is followed by the real next forecast, an interrupted transfer is partial and resumes at its block edge, limits give their own error code.
// Note: evidence class Simulation verified (candidate simulation plus a pure reference model for the mutants); no browser, no flag or state injection (lib/campaign-fixtures.cjs has no setter).
// Note: groups: PROPS (pure properties over the reference model, green now), NOW (real tree: flight.windows forecast, green now), ENGINE (RED until waves 2-4: offers/traffic/receipt API of design-camp3 s5).
// Usage: node scripts/guided-reception-honesty-check.cjs [--mutate=NAME]; mutants: reuse-closed-window, restart-from-zero, complete-at-nominal, limits-ignored, product-forecast-shift, injection-lint-blind, engine-partial-discarded, engine-size-from-table
const fs = require('node:fs');
const path = require('node:path');
const fx = require('./lib/campaign-fixtures.cjs');
const { checkName, judge, mutantArg, withMutantDir } = require('./lib/mutate.cjs');

const MUTANTS = ['reuse-closed-window', 'restart-from-zero', 'complete-at-nominal', 'limits-ignored', 'product-forecast-shift', 'injection-lint-blind', 'engine-partial-discarded', 'engine-size-from-table'];
const ENGINE_EDITS = {
  'engine-partial-discarded': [['84-ops-services.js', 'x.partial[j.key] = Math.floor(j.gotMB / rxBlockMB() + 1e-9) * rxBlockMB();', 'x.partial[j.key] = 0;']],
  'engine-size-from-table': [['84-ops-services.js', 'j.sizeMB = Math.max(offer.bytes, 1) / 1e6;', 'j.sizeMB = 7.8;']],
};
const NAME = mutantArg(process.argv);
if (NAME) checkName(NAME, MUTANTS);
const fails = [];
const ok = (group, name, cond, info) => { if (!cond) fails.push(group + ' ' + name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); if (!NAME) console.log((cond ? 'PASS ' : 'FAIL ') + group + ' ' + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 160))); };

// Note: pure properties over any receiver model `m` with forecast/windows/miss/transfer/archive.
function props(m) {
  const f0 = m.forecast(), w1 = f0[0];
  const next = m.miss(w1);
  ok('PROPS', 'miss: next contact is the forecast successor, not shifted', next && next.id === f0[1].id && next.open === f0[1].open && next.open >= w1.close, next);
  ok('PROPS', 'miss: closed window is not offered again', !m.windows(w1.close + 1).some((w) => w.id === w1.id));
  const w2 = m.windows(w1.close + 1)[0];
  const rate = 0.5, size = 10;
  const a = m.transfer('pkg', size, rate, w1, w1.open + 8);
  ok('PROPS', 'interrupt: transfer is partial with a fraction below 1', a.complete === false && a.fraction > 0 && a.fraction < 1, a);
  ok('PROPS', 'interrupt: stored part ends on a block edge', a.complete === false && Math.abs(a.edgeMB / 0.5 - Math.round(a.edgeMB / 0.5)) < 1e-9 && a.edgeMB <= a.gotMB, a);
  const b = m.transfer('pkg', size, rate, w2, w2.close);
  ok('PROPS', 'resume: continues at the stored edge, not from zero', b.startMB === a.edgeMB && b.startMB > 0, b);
  ok('PROPS', 'resume: finished bytes equal the package size', b.complete === true && b.gotMB === size, b);
  ok('PROPS', 'resume: completion time follows bandwidth, not the nominal duration', b.complete && Math.abs(b.finishT - (w2.open + (size - b.startMB) / rate)) < 1e-6, b);
  const lim = [[{ cold: true }, 'E-COM-0602'], [{ mispointed: true }, 'E-COM-0604'], [{ archiveFull: true }, 'E-COM-0606'], [{}, null]];
  for (const [o, code] of lim) ok('PROPS', 'limit ' + (Object.keys(o)[0] || 'none') + ' -> ' + code, m.archive(o).code === code, m.archive(o));
}


// Note: ENGINE group: real transfers through the real receiver with an arbitrary (non-scenario) source; contacts are open opportunity handles, nothing is injected into S.*.
const RXD = 'comms.receiver_b';
const DEST = 'records.incoming';
async function contact(W, opts) {
  const O = W.w.sandbox.H.ops;
  const eq = O.equip.get(RXD);
  eq.impl.set('front_end', true, null); eq.impl.set('dish_track', opts.noTrack ? false : true, null);
  const c = O.op.create({ kind: 'OPP', device: 'comms.relay_a', status: 'running', flags: { open: true, opened: true }, data: { rateMbps: 5, band: 'Ka-2' } });
  const t = O.op.create({ device: RXD, member: 'transfer', args: {} });
  eq.impl.call('transfer', { contact: c.id, destination: DEST }, t, undefined);
  const seen = { key: null, sizeMB: null, startMB: null, op: t, maxMB: 0, t0: O.clock.t, tEnd: null };
  for (let i = 0; i < (opts.noTrack ? 3 : 400); i++) {
    await W.jump(20);
    const x = O.services.state().rx;
    if (x.xfer && seen.key === null && x.xfer.key) { seen.key = x.xfer.key; seen.sizeMB = x.xfer.sizeMB; seen.startMB = x.xfer.startMB; }
    if (x.xfer) seen.maxMB = Math.max(seen.maxMB, x.xfer.gotMB);
    if (opts.cutAtMB && x.xfer && x.xfer.gotMB >= opts.cutAtMB && c.status !== 'closed') O.op.update(c, { status: 'closed', flags: { open: false, closed: true } });
    if (!x.xfer && (t.status === 'done' || t.status === 'failed' || t.status === 'rejected')) break;
  }
  O.op.update(c, { status: 'closed', flags: { open: false, closed: true } });
  await W.jump(10);
  seen.tEnd = O.clock.t;
  return seen;
}
// Note: arbitrary source id and dataset: four 1 MB text frames, class safety so it is first in the traffic order.
async function engine(dir) {
  const W = await fx.world({ directory: dir });
  const O = W.w.sandbox.H.ops, S = O.sources, MB = 1e6;
  const miss = W.probe(['ident', 'source', 'traffic', 'existing']);
  ok('ENGINE', 'landed API groups present', Object.keys(miss).length === 0, miss);
  S.define({ id: 'zq.hon.src', kind: 'actor', external: true, inputs: [], output: { kind: 'fx', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never', defaultClass: 'routine' }, clockClass: 'plate' });
  const frames = [1, 2, 3, 4].map((n) => ({ ordinal: n, kind: 'text', text: 'ZQ' + n + ' ' + String.fromCharCode(97 + n).repeat(1e6 - 4) }));
  const ds = S.seed('zq.hon.src', { producedAt: -900, title: 'zq arbitrary package', class: 'safety', frames, setSize: 4 });
  const offer = S.offers(O.clock.t).find((o) => o.datasetId === ds.datasetId);
  ok('ENGINE', 'arbitrary-id source is first in the traffic queue with measured bytes', O.traffic.queue({ t: O.clock.t })[0].offerId === offer.offerId && offer.bytes === ds.bytes && ds.bytes >= 3.9 * MB, [offer.bytes]);
  const a = await contact(W, { cutAtMB: 1.3 });
  ok('ENGINE', 'cut contact: transfer size is the measured offer bytes', a.key === offer.offerId && Math.abs(a.sizeMB - ds.bytes / MB) < 1e-9, [a.key, a.sizeMB]);
  ok('ENGINE', 'cut contact: job fails E-COM-0605 (partial), not success', a.op.status === 'failed' && a.op.error && a.op.error.code === 'E-COM-0605', [a.op.status, a.op.error && a.op.error.code]);
  const kept = O.services.state().rx.partial[offer.offerId];
  ok('ENGINE', 'partial-at-block-edge: stored part is a positive 0.5 MB multiple not beyond the received bytes', Number.isFinite(kept) && kept > 0 && Math.abs(kept / 0.5 - Math.round(kept / 0.5)) < 1e-9 && kept <= a.maxMB + 1e-9, [kept, a.maxMB]);
  const st = O.reception.status();
  // Attention: FINDING F-1 (owner 94a deliver, line 278): partialBytes stores the raw received bytes, the receiver resumes at the block edge, so the status resume point overstates the stored part.
  ok('ENGINE', 'reception status resume point equals the real resume edge', st.resume && Math.abs(st.resume.bytes - kept * MB) < 2, [st.resume, kept]);
  // Attention: FINDING F-2 (owner 94d derive): the failure op and the partial receipt share a tick, so `last.t > failure.t` is false and the phase reads failed, not partial.
  ok('ENGINE', 'reception status after a cut with a stored partial reads partial', st.phase === 'partial', st.phase);
  const recA = O.records.get(a.op.result.record);
  ok('ENGINE', 'partial record is marked incomplete with a fraction below 1', recA && recA.receipts[0].complete === false && recA.receipts[0].fraction < 1, recA && recA.receipts);
  const b = await contact(W, {});
  ok('ENGINE', 'resume-not-zero: next contact starts at the stored edge', b.startMB !== null && Math.abs(b.startMB - kept) < 1e-9 && b.startMB > 0, [b.startMB, kept]);
  ok('ENGINE', 'resume completes (done) with the dataset content id', b.op.status === 'done', [b.op.status, b.op.error]);
  const recB = b.op.result && O.records.get(b.op.result.record);
  ok('ENGINE', 'completed record carries a complete receipt and the dataset content id', recB && recB.contentId === ds.contentId && recB.receipts[recB.receipts.length - 1].complete === true, recB && recB.receipts);
  // Note: completion at real time: the first contact moved maxMB in (cut - t0) seconds; the resume needs only the rest, so it must take less than a full restart and more than zero.
  const dur = (s) => s.tEnd - s.t0;
  ok('ENGINE', 'completion time follows the bytes still needed (resume shorter than a full transfer, receipt time inside the contact)', recB && dur(b) > 0 && recB.receipts[recB.receipts.length - 1].t > b.t0 && recB.receipts[recB.receipts.length - 1].t <= b.tEnd && dur(b) < dur(a) + (ds.bytes / MB - a.maxMB) * 40, [dur(a), dur(b), a.maxMB]);
  // Note: missed pass: pure contact derivation over the real forecast list.
  const ws = W.J('H.ops.flight.windows(4)');
  const c1 = O.reception.contactOf(ws, ws[0].close + 1);
  ok('ENGINE', 'missed-pass: after the first close the contact is the forecast successor, unshifted', ws.length >= 2 && c1 && c1.id === ws[1].id && c1.open === ws[1].open && c1.state === 'forecast', [c1, ws.slice(0, 2).map((w) => [w.id, w.open])]);
  ok('ENGINE', 'missed-pass: the closed window is never offered again', !O.reception.contactOf(ws.slice(1), ws[0].close + 1) || O.reception.contactOf(ws.slice(1), ws[0].close + 1).id !== ws[0].id);
  // Note: limits: no lock -> E-COM-0604, nothing stored.
  const W2 = await fx.world({ directory: dir });
  const O2 = W2.w.sandbox.H.ops;
  const n0 = O2.records.list().length;
  const lock = await contact(W2, { noTrack: true });
  ok('ENGINE', 'limits: dish not tracking ends E-COM-0604 and stores nothing', lock.op.status === 'failed' && lock.op.error && lock.op.error.code === 'E-COM-0604' && O2.records.list().length === n0, [lock.op.status, lock.op.error && lock.op.error.code, O2.records.list().length - n0]);
  return W;
}

(async () => {
  if (NAME && !['product-forecast-shift', 'injection-lint-blind', 'engine-partial-discarded', 'engine-size-from-table'].includes(NAME)) {
    props(fx.refReceiver(NAME));
    judge(NAME, fails);
  }
  if (NAME === 'injection-lint-blind') {
    // Note: the guard must see a flag write in this check file; the mutant adds one in memory.
    const src = fs.readFileSync(__filename, 'utf8') + '\nS.fla' + 'gs.F9 = true;\n';
    const hit = fx.lintInjection(src);
    judge(NAME, hit.length ? [hit[0]] : []);
  }
  if (ENGINE_EDITS[NAME]) {
    const { withMutantDir } = require('./lib/mutate.cjs');
    await withMutantDir({ edits: ENGINE_EDITS[NAME], prefix: 'recv-' + NAME }, (d) => engine(d).catch((e) => ok('ENGINE', 'engine ran', false, String(e && e.message || e))));
    judge(NAME, fails);
  }
  const own = fx.lintInjection(fs.readFileSync(__filename, 'utf8'));
  ok('PROPS', 'check source contains no flag/state injection', own.length === 0, own);
  if (!NAME) props(fx.refReceiver());

  // ---- NOW: the real forecast survives a missed pass unchanged.
  async function now(dir) {
    const W = await fx.world({ directory: dir });
    const before = W.J('H.ops.flight.windows(4)');
    ok('NOW', 'forecast lists at least two future windows', before.length >= 2, before.length);
    // Attention: the full miss (jump past the first close, about 170 s of simulation) runs only with --sim; the default run checks the forecast under 60 s of passing time.
    await W.jump(process.argv.includes('--sim') ? before[0].close - W.now() + 5 : 60);
    const after = W.J('H.ops.flight.windows(4)');
    const sim = process.argv.includes('--sim'), k = sim ? 1 : 0;
    ok('NOW', (sim ? 'after a missed pass the first window is the forecast successor' : 'forecast does not shift while time passes'), after[0] && after[0].pass === before[k].pass && Math.abs(after[0].open - before[k].open) < 1, { want: before[k], got: after[0] });
    ok('NOW', 'every offered window is still in the future', after.every((w) => w.close > W.now()), after.map((w) => w.close));
    if (sim) ok('NOW', 'after a missed pass the closed window is gone', !after.some((w) => w.pass === before[0].pass));
    const miss = W.probe(['existing']);
    ok('NOW', 'existing API names present', !miss.existing, miss);
    return W;
  }
  let wd = null;
  try {
    if (NAME === 'product-forecast-shift') {
      await withMutantDir({ edits: [['85-ops-flight.js', 'return winCache.list.filter((w) => w.close > t).slice(0, n).map((w) => Object.assign({}, w));', 'return winCache.list.filter((w) => w.close > t).slice(0, n).map((w) => Object.assign({}, w, { open: w.open + Math.floor(t / 20) }));']], prefix: 'recv-honesty' }, now);
      judge(NAME, fails);
    }
    wd = await now();
  } catch (e) { ok('NOW', 'real-tree group ran', false, String(e && e.message || e).slice(0, 120)); }

  // ---- ENGINE: real transfers (see engine()).
  try { await engine(); } catch (e) { ok('ENGINE', 'engine group ran', false, String(e && e.message || e).slice(0, 160)); }
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
