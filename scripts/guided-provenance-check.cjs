#!/usr/bin/env node
'use strict';
// Note: C-027 / A39: sources, immutable datasets, provenance fixed at production, frozen producer environment, receipts and holders as separate facts.
// Note: evidence class Simulation verified on the candidate worker files; no browser. Fixtures are non-scenario sources registered through the public API.
// Usage: node scripts/guided-provenance-check.cjs [--mutate=NAME]
// Note: mutants: reception-rewrites-producedAt | assign-recomputes-payload | producer-reads-prog | partial-as-corrupt | copy-changes-contentId | claims-promoted
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['reception-rewrites-producedAt', 'assign-recomputes-payload', 'producer-reads-prog', 'partial-as-corrupt', 'copy-changes-contentId', 'claims-promoted'];
const SRC = '94a-ops-source.js';
// Note: each edit breaks exactly one rule in a copy of the engine file; anchors must appear once (replaceOnce enforces it).
const EDITS = {
  'reception-rewrites-producedAt': [[SRC, 'O.records.receive(rec.id, receipt);', 'O.records.receive(rec.id, receipt); rec.producedAt = t;']],
  'assign-recomputes-payload': [[SRC, 'const frames = ds.frames;', 'const frames = src && src.model ? runModel(src, t).frames : ds.frames;']],
  'producer-reads-prog': [[SRC, "if (!declared.has(ref) || deniedForExternal(src, ref)) throw new Error('V-SRC env read refused: ' + ref);", 'if (false) throw new Error(ref);']],
  'partial-as-corrupt': [[SRC, "got ? 'present' : 'undelivered'", "got ? 'present' : 'corrupt'"]],
  'copy-changes-contentId': [[SRC, 'const contentId = complete ? ds.contentId : partialId;', 'const contentId = complete ? O.ident.contentId({ c: ds.contentId, h: rc.holder }) : partialId;']],
  'claims-promoted': [[SRC, "status: c.value === undefined || c.value === null ? 'unknown' : 'claimed'", "status: c.value === undefined || c.value === null ? 'unknown' : 'verified'"]],
};

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 220))); };
  const mk = async () => { const w = createSimulation({ seed: 7, directory }); await w.init(); return w.sandbox.H.ops; };
  const O = await mk();
  const S = O.sources;
  if (!S || !O.provenance || typeof S.define !== 'function') return ['API missing: O.sources / O.provenance'];
  const store = Object.keys(O.services.RSTORES)[0];
  const store2 = Object.keys(O.services.RSTORES)[1];
  const fx = { bias: 1 };

  // Note: 1 input access rule: an external source cannot declare onboard data.
  for (const ref of ['prog.list', 'inventory.items', 'analysis.result', 'campaign.flags', 'records.get', 'flags.any']) {
    const r = S.define({ id: 'fx.bad.' + ref, kind: 'actor', external: true, inputs: [ref], output: { kind: 'x', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: 'plate' });
    ok(r && r.ok === false && r.diag === 'V-SRC', 'external source naming onboard ref ' + ref + ' is refused at define', r);
  }
  S.registerEnv('env.shelf.pulse', (t) => ({ periodS: 2400, windowS: 360, nextS: 2400 * Math.ceil(t / 2400), bias: fx.bias }));
  S.registerEnv('env.other', () => 1);
  S.registerEnv('prog.list', () => ['secret'], { onboard: true });
  const model = (env, t) => {
    const v = env.read('env.shelf.pulse');
    return { title: 'forecast row', frames: [{ ordinal: 1, kind: 'text', text: 'next pulse at ' + v.nextS + ' bias ' + v.bias + ' computed ' + t }] };
  };
  const base = { output: { kind: 'forecast', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' } };
  const d1 = S.define(Object.assign({ id: 'fx.shelf', kind: 'environment', external: true, inputs: ['env.shelf.pulse'], clockClass: 'g2.ingress', model }, base));
  ok(d1 && d1.ok === true, 'external source with environment input accepted', d1);
  const d2 = S.define(Object.assign({ id: 'fx.local', kind: 'equipment', external: false, inputs: ['prog.list'], clockClass: 'ship.ctl' }, base));
  ok(d2 && d2.ok === true, 'internal source may name onboard data', d2);
  const d3 = S.define(Object.assign({ id: 'fx.mixed', kind: 'actor', external: true, inputs: [], clockClass: 'plate' }, base));
  ok(d3 && d3.ok === true, 'second external source accepted', d3);

  // Note: 2 frozen environment reader: no handle to onboard state, undeclared refs throw.
  let seenEnv = null;
  const tryMake = (fn) => { try { S.produce('fx.shelf', 90, (env) => { seenEnv = env; return fn(env); }); return null; } catch (e) { return String(e && e.message); } };
  ok(/V-SRC/.test(tryMake((env) => { env.read('prog.list'); return { frames: [] }; }) || ''), 'producer reading an onboard ref throws');
  ok(/V-SRC/.test(tryMake((env) => { env.read('env.other'); return { frames: [] }; }) || ''), 'producer reading an undeclared ref throws');
  ok(seenEnv && Object.isFrozen(seenEnv) && !('O' in seenEnv) && !('prog' in seenEnv) && !('records' in seenEnv) && typeof seenEnv.read === 'function', 'env reader is frozen and exposes only read()', seenEnv && Object.keys(seenEnv));

  // Note: 3 production: identity and payload frozen at production.
  const ds = S.produce('fx.shelf', 3000, null);
  ok(ds && ds.origin.kind === 'produced' && ds.producedAt === 3000 && ds.uncertaintyS === 0.5 && /^c-/.test(ds.contentId) && ds.bytes > 0, 'produced dataset has kind, time, clock uncertainty, content id, measured bytes', ds && [ds.origin, ds.producedAt, ds.uncertaintyS, ds.bytes]);
  const text0 = S.text(ds.datasetId);
  ok(/bias 1 computed 3000/.test(text0), 'payload was computed from the environment at production', text0);
  let threw = false;
  try { ds.frames[0].text = 'edited'; } catch (e) { threw = true; }
  ok(Object.isFrozen(ds) && Object.isFrozen(ds.frames) && Object.isFrozen(ds.frames[0]) && S.text(ds.datasetId) === text0 && S.verify(ds.datasetId) === true, 'dataset is deeply frozen and verifies', threw);
  fx.bias = 99;
  O.records.add({ id: 'fx.local.rule', type: 'NOTE', title: 'onboard edit', data: { text: 'rule changed' } });
  ok(S.dataset(ds.datasetId).contentId === ds.contentId && S.verify(ds.datasetId), 'environment and onboard edits after production do not touch the dataset');
  const nBefore = S.datasets().length;
  S.offers(3000); S.verify(ds.datasetId); O.audit.census();
  ok(S.datasets().length === nBefore, 'reads (offers, verify, census) create no dataset');
  ok(S.offers(2999).every((o) => o.datasetId !== ds.datasetId), 'nothing is offered before the emission time');
  const off = S.offers(3000).find((o) => o.datasetId === ds.datasetId);
  ok(off && off.availableFrom === 3000 && off.createdAt === 3000 && off.bytes === ds.bytes && /^of-/.test(off.offerId) && off.contentId === ds.contentId, 'offer carries dataset identity, bytes, times', off);

  // Note: 4 reception: record identity equals the dataset, a receipt is appended, nothing is recomputed.
  const rec = S.deliver(off.offerId, { t: 5000, holder: store, via: 'relay', contact: 'C-1', bytesReceived: off.bytes });
  ok(rec && rec.producedAt === 3000, 'reception keeps the production time', rec && rec.producedAt);
  ok(rec && rec.origin.kind === 'received' && rec.origin.producer === 'fx.shelf' && rec.origin.external === true, 'received record is marked received from the external producer', rec && rec.origin);
  ok(rec && rec.contentId === ds.contentId && O.records.verify(rec.id), 'record content id equals the dataset content id and verifies', rec && [rec.contentId, ds.contentId]);
  ok(rec && rec.data.text === text0, 'record payload is the frozen production payload (nothing recomputed at reception)', rec && rec.data.text);
  const rc0 = rec && rec.receipts[0];
  ok(rc0 && rc0.t === 5000 && rc0.complete === true && rc0.fraction === 1 && Math.abs(rc0.uncertaintyS - 0.52) < 1e-9, 'one receipt with reception time, complete, summed clock uncertainty 0.52 s', rc0);
  const rec2 = S.deliver(off.offerId, { t: 5100, holder: store2, via: 'relay', contact: 'C-2', bytesReceived: off.bytes });
  ok(rec2 && rec2.id !== rec.id && rec2.contentId === rec.contentId, 'a second delivery to another holder keeps the content id', rec2 && rec2.contentId);
  const rr = O.records.get(rec.id);
  rr.copies.push({ store: store2, ok: true, t: 6000 });
  ok(rr.contentId === ds.contentId && O.records.verify(rr.id), 'a copy keeps the content id');

  // Note: 5 clock classes as data and the combination.
  const cc = S.clockClasses();
  ok(cc['ship.ctl'] === 0.005 && cc.receiver === 0.02 && cc.plate === 0.05 && cc['g2.ingress'] === 0.5, 'clock class table', cc);
  ok(Math.abs(S.combineUncertainty(['g2.ingress', 'receiver']) - 0.52) < 1e-9 && S.combineUncertainty(['g2.ingress', 'nope']) === null, 'combination sums; unknown class gives unknown (null)');

  // Note: 6 four separate facts: corrupt at source, absent at source, partial delivery, holder loss; plus claims.
  const txt = (w, n) => w.repeat(n);
  const mixedSpec = () => ({
    title: 'mixed set', setSize: 4,
    claims: { author: { value: 'A. Okafor' }, signature: { value: 'present, key not in keyring' } },
    frames: [{ ordinal: 1, kind: 'text', text: txt('alpha ', 50), state: 'present' }, { ordinal: 2, kind: 'text', text: txt('bravo ', 50), state: 'corrupt' }, { ordinal: 3, kind: 'text', state: 'absent' }, { ordinal: 4, kind: 'text', text: txt('delta ', 50), state: 'present' }],
    repeat: { rule: 'afterCarrierComplete', frames: [{ ordinal: 3, kind: 'text', text: 'charlie repeated', state: 'present' }] },
  });
  const mx = S.produce('fx.mixed', 4000, () => mixedSpec());
  const mo = S.offers(4000).find((o) => o.datasetId === mx.datasetId);
  const m1 = S.manifest(mx.datasetId);
  ok(m1 && m1.setSize === 4 && m1.present.join() === '1,4' && m1.corrupt.join() === '2' && m1.absent.join() === '3', 'manifest lists present/corrupt/absent frames separately', m1);
  ok(S.offers(4000).every((o) => !o.repeat), 'repeat is not offered before the carrier is received');
  const f1 = mx.frames[0].bytes;
  const part = S.deliver(mo.offerId, { t: 4500, holder: store, via: 'relay', contact: 'C-3', bytesReceived: f1 + 1 });
  const st = (r) => r.data.frames.map((f) => f.state).join();
  ok(part && st(part) === 'present,undelivered,absent,undelivered', 'partial delivery: unreceived frames are undelivered, not corrupt; absent stays absent', part && st(part));
  const pr = part && part.receipts[0];
  ok(pr && pr.complete === false && pr.fraction > 0 && pr.fraction < 1 && pr.frames.present === 1 && pr.frames.corrupt === 0, 'partial receipt: incomplete, fraction below 1, no corrupt frames counted', pr);
  ok(S.offers(4600).every((o) => !o.repeat), 'repeat is not offered after a partial delivery');
  ok(S.offers(4600).find((o) => o.datasetId === mx.datasetId).partialBytes >= 0, 'offer still listed after partial delivery');
  const full = S.deliver(mo.offerId, { t: 7000, holder: store, via: 'relay', contact: 'C-4', bytesReceived: mo.bytes });
  ok(full && st(full) === 'present,corrupt,absent,present', 'full delivery: corrupt and absent frames keep their source state', full && st(full));
  const fr = full && full.receipts[0];
  ok(fr && fr.complete === true && fr.fraction === 1 && fr.frames.present === 2 && fr.frames.corrupt === 1 && fr.frames.missing === 1, 'full receipt: complete although a frame is corrupt and one absent at source', fr);
  const rep = S.offers(7000).find((o) => o.repeat && o.carrier === mx.datasetId);
  ok(rep && rep.availableFrom === 7000 && rep.createdAt === 4000, 'common retransmission appears after the carrier is completely received, keeping the original production time', rep);
  const repDs = rep && S.dataset(rep.datasetId);
  ok(repDs && repDs.frames.length === 1 && repDs.frames[0].ordinal === 3 && repDs.frames[0].state === 'present' && repDs.producedAt === 4000, 'repeat dataset carries the retained frame with its own identity', repDs && repDs.frames);
  full.copies[0].ok = false;
  const hold = O.records.holders(full.id);
  ok(hold[0] && hold[0].ok === false && st(full) === 'present,corrupt,absent,present' && fr.complete === true && full.contentId === mx.contentId, 'holder loss changes only the holder, not frames, receipt or content id', hold);
  const v = O.provenance.view(full.id);
  const row = (l) => (v && v.rows || []).find((r) => r.label === l);
  ok(row('Source') && /fx\.mixed/.test(row('Source').value) && row('Received at') && row('Copy held') && row('Copy held').status === 'lost', 'provenance view rows: Source, Received at, Copy held (lost)', v && v.rows);
  ok(O.provenance.view(rec.id).rows.find((r) => r.label === 'Copy held').status !== 'lost', 'intact holder is not shown as lost');

  // Note: 7 claims never promote themselves.
  ok(full.claims.signature.status === 'claimed' && full.claims.author.status === 'claimed' && full.claims.signature.value === 'present, key not in keyring', 'signature present with key not in keyring stays claimed', full.claims);
  ok(rec.claims.signature.status === 'unknown', 'a source with no signature claim has unknown signature', rec.claims);

  // Note: 8 seeded history: typed historical datasets, no produced seed, no packageFor.
  const hist = S.datasets().filter((d) => d.origin.kind === 'historical');
  ok(hist.length >= 6, 'seeded historical datasets exist (essential sets, plates, carrier)', hist.length);
  ok(hist.every((d) => d.producedAt <= 0 && d.inputs.length === 0 && d.origin.external === true), 'every historical dataset is produced at or before the run start with no inputs and an external origin');
  ok(!S.datasets().some((d) => d.origin.kind === 'produced' && d.producedAt <= 0 && d.datasetId !== undefined && /^seed/.test(d.origin.how || '')), 'no seeded produced dataset');
  ok(O.content.packageFor === undefined && O.content.packageCount === undefined, 'content.packageFor and packageCount are removed');
  ok(hist.every((d) => d.frames.every((f) => f.bytes >= 0)) && hist.some((d) => d.frames.some((f) => f.kind === 'raster' && f.bytes > 8e6 * 1.5)), 'bytes are measured from content (raster width x height x bits)');
  ok(hist.every((d) => !/\bsizeMB\b/.test(JSON.stringify(d.frames))), 'no authored size field on frames');

  // Note: 9 audit census and persistence.
  const cen = O.audit.census();
  ok(cen.categories.sources && cen.categories.datasets && cen.categories.sources.count >= 4 && cen.categories.sources.violations.length === 0 && cen.categories.datasets.violations.length === 0, 'sources and datasets are audited with zero violations', cen.categories.sources && [cen.categories.sources.violations, cen.categories.datasets && cen.categories.datasets.violations]);
  const snap = JSON.parse(JSON.stringify(O.persist.snapshot()));
  ok(snap.parts.sources && snap.parts.sources.v >= 1, 'sources persist under the key sources');
  const O2 = await mk();
  O2.persist.restore(snap);
  const ds2 = O2.sources.dataset(ds.datasetId);
  ok(ds2 && ds2.contentId === ds.contentId && ds2.producedAt === 3000 && O2.sources.text(ds.datasetId) === text0 && Object.isFrozen(ds2), 'produced dataset survives save and restore frozen and unchanged', ds2 && ds2.contentId);
  ok(O2.sources.offers(7000).some((o) => o.repeat && o.carrier === mx.datasetId), 'delivery state survives restore (repeat still available)');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok provenance check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'prov-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
