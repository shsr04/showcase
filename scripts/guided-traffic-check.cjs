#!/usr/bin/env node
'use strict';
// Note: C-028 / C-015 AC3,5 (A38): one metadata-driven traffic policy: order, chunk budget, offer lifecycle, receiver behaviour.
// Note: evidence class Simulation verified on the candidate worker files; no browser. Fixtures are non-scenario sources registered through the public API.
// Usage: node scripts/guided-traffic-check.cjs [--mutate=NAME]
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['story-exempt', 'size-from-table', 'deadline-last-ignored', 'partial-discarded', 'budget-hardcoded', 'index-substitutes-data', 'default-40mb', 'class-order-swapped', 'no-deadline-first', 'partial-ignored', 'id-privilege', 'chunk-hardcoded', 'urgent-discards-partial'];
const TR = '94b-ops-traffic.js';
const SV = '84-ops-services.js';
// Note: each edit breaks exactly one rule in a copy of the product files; anchors must appear once (replaceOnce enforces it).
const KEYSTR = 'fin(m.deadline) ? m.deadline : Infinity,';
const MUT = {
  'story-exempt': [[TR, 'return [rankOf.get(classify(m)),', "return [String(o.sourceId).indexOf('relay_a') >= 0 ? -1 : rankOf.get(classify(m)),"]],
  'size-from-table': [[SV, 'j.sizeMB = Math.max(offer.bytes, 1) / 1e6;', "j.sizeMB = offer.class === 'bulk' ? 12.6 : 7.8;"]],
  'deadline-last-ignored': [[TR, KEYSTR, 'fin(m.deadline) ? m.deadline : -Infinity,']],
  'partial-discarded': [[SV, 'x.partial[j.key] = Math.floor(j.gotMB / rxBlockMB() + 1e-9) * rxBlockMB();', 'x.partial[j.key] = 0;']],
  'budget-hardcoded': [[TR, 'const B = fin(budgetBytes) && budgetBytes > 0 ? Math.floor(budgetBytes) : cfg.budgetBytes;', 'const B = 8e6;']],
  'index-substitutes-data': [[TR, 'const done = o.completeAt !== null && o.completeAt !== undefined;', 'const done = (o.completeAt !== null && o.completeAt !== undefined) || S().datasets().some((d) => d.frames.some((f) => (f.refs || []).includes(o.datasetId)) && allOffers(t).some((x) => x.datasetId === d.datasetId && x.completeAt !== null && x.completeAt !== undefined));']],
  'default-40mb': [[SV, 'j.sizeMB = Math.max(offer.bytes, 1) / 1e6;', 'j.sizeMB = 40;']],
  'class-order-swapped': [[TR, "{ id: 'safety', rank: 0,", "{ id: 'safety', rank: 1,"], [TR, "{ id: 'deadline-bound', rank: 1,", "{ id: 'deadline-bound', rank: 0,"]],
  'no-deadline-first': [[TR, KEYSTR, '0,']],
  'partial-ignored': [[TR, 'partialOf(o, ctx) > 0 ? 0 : 1,', '1,']],
  'id-privilege': [[TR, 'return [rankOf.get(classify(m)),', "return [/^of-7b7f/.test(String(o.offerId)) ? -1 : rankOf.get(classify(m)),"]],
  'chunk-hardcoded': [[TR, 'const chunks = ds ? chunk(ds).chunks.map((x) => {', 'const chunks = ds ? chunk(ds, 8e6).chunks.map((x) => {'], [TR, 'const ch = chunk(ds).chunks;', 'const ch = chunk(ds, 8e6).chunks;']],
  'urgent-discards-partial': [[SV, 'j.pkg = j.key = offer.offerId;', 'for (const k of Object.keys(x.partial || {})) if (k !== offer.offerId) delete x.partial[k]; j.pkg = j.key = offer.offerId;']],
};
const EDITS = (name) => MUT[name];

// Note: seeded generator so a failure is reproducible.
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 260))); };
  const mk = async () => { const w = createSimulation({ seed: 7, directory }); await w.init(); return w; };
  const W = await mk();
  const O = W.sandbox.H.ops;
  const T = O.traffic;
  if (!T || typeof T.order !== 'function' || typeof T.chunk !== 'function' || typeof T.queue !== 'function' || typeof T.progress !== 'function') return ['API missing: O.traffic order/chunk/queue/progress'];
  const S = O.sources;

  // ---------------------------------------------------------------- A: pure order (property test)
  const CLASS_NAMES = ['safety', 'urgent', 'deadline', 'deadline-bound', 'routine', 'bulk', 'raw', 'story', undefined];
  const RANK = { safety: 0, urgent: 0, deadline: 1, 'deadline-bound': 1, routine: 2, bulk: 3, raw: 3 };
  // Note: independent oracle; a class name outside the table is routine, a finite deadline lifts routine to deadline-bound.
  const oracleKey = (o) => {
    const m = o.metadata || {};
    let r = RANK[m.class];
    if (r === undefined) r = 2;
    if (r === 2 && Number.isFinite(m.deadline)) r = 1;
    return [r, Number.isFinite(m.deadline) ? m.deadline : Infinity, (o.partialBytes || 0) > 0 ? 0 : 1, o.createdAt, o.offerId];
  };
  const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
  const oracle = (list) => list.slice().sort((a, b) => cmp(oracleKey(a), oracleKey(b))).map((o) => o.offerId);
  const ids = (list) => list.map((o) => o.offerId);
  const R = rng(20261020);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const gen = (n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const cls = pick(CLASS_NAMES);
      out.push({
        offerId: 'of-' + Math.floor(R() * 1e9).toString(36) + i, datasetId: 'ds-' + Math.floor(R() * 1e9), sourceId: pick(['src.a', 'src.b', 'src.relay_a.forward']), title: 'T' + i,
        bytes: 1 + Math.floor(R() * 2e7), frames: [1, 2], createdAt: Math.floor(R() * 6) * 100 - 300, availableFrom: 0,
        metadata: { class: cls, deadline: R() < 0.4 ? Math.floor(R() * 5) * 50 : null }, partialBytes: R() < 0.3 ? 500000 * (1 + Math.floor(R() * 3)) : 0,
      });
    }
    return out;
  };
  let bad = null;
  for (let k = 0; k < 80 && !bad; k++) {
    const set = gen(6 + Math.floor(R() * 10));
    const got = ids(T.order(set, { t: 0 }));
    const want = oracle(set);
    if (JSON.stringify(got) !== JSON.stringify(want)) bad = { k, got, want };
    else if (JSON.stringify(ids(T.order(shuffle(set), { t: 0 }))) !== JSON.stringify(want)) bad = { k, why: 'input order changes the result' };
    else {
      // Note: renaming dataset, source and title and re-packetising (bytes, frames) must not change the order; ids keep their relative order.
      const ren = set.map((o, i) => Object.assign({}, o, { datasetId: 'zz' + i, sourceId: 'src.renamed.' + (i % 3), title: 'X' + (99 - i), bytes: 1 + (i * 7919) % 1e6, frames: [9], chunks: [{ bytes: 1 }] }));
      if (JSON.stringify(ids(T.order(ren, { t: 0 }))) !== JSON.stringify(want)) bad = { k, why: 'rename / re-packetise changes the order' };
      const later = set.map((o) => Object.assign({}, o, { metadata: Object.assign({}, o.metadata) }));
      if (!bad && JSON.stringify(ids(T.order(later, { t: 99999 }))) !== JSON.stringify(want)) bad = { k, why: 'passing time (missed deadlines) changes the class or order' };
    }
  }
  ok(!bad, 'order equals the oracle key (class, deadline, partial at equal key, createdAt, id) and is invariant under permutation, renaming, re-packetising and passing time', bad);
  const base = { createdAt: 0, availableFrom: 0, bytes: 100, partialBytes: 0 };
  const mkO = (id, cls, dl, extra) => Object.assign({ offerId: id }, base, { metadata: { class: cls, deadline: dl === undefined ? null : dl } }, extra || {});
  const ord = (l, ctx) => ids(T.order(l, ctx || { t: 0 })).join(',');
  ok(ord([mkO('r', 'routine'), mkO('b', 'bulk'), mkO('d', 'deadline', 50), mkO('s', 'safety')]) === 's,d,r,b', 'classes: safety > deadline-bound > routine > bulk');
  ok(ord([mkO('a', 'routine'), mkO('b', 'routine', 10), mkO('c', 'routine', 5)]) === 'c,b,a', 'within a class a deadline comes first, the earlier first, no deadline last');
  ok(ord([mkO('p', 'routine', 100, { partialBytes: 1e6 }), mkO('q', 'routine', 50)]) === 'q,p', 'partial does not beat an earlier deadline');
  ok(ord([mkO('p', 'routine', null, { partialBytes: 1e6, createdAt: 5 }), mkO('q', 'routine', null, { createdAt: 1 })]) === 'p,q', 'partial first at equal class and deadline');
  ok(ord([mkO('y', 'bulk', null, { createdAt: 3 }), mkO('x', 'bulk', null, { createdAt: 3 }), mkO('z', 'bulk', null, { createdAt: 2 })]) === 'z,x,y', 'then createdAt, then offer id');
  ok(ord([mkO('late', 'deadline', -100), mkO('r', 'routine')], { t: 1e6 }) === 'late,r' && T.classify({ class: 'deadline', deadline: -100 }) === 'deadline-bound', 'a missed deadline keeps its class and place');
  ok(T.classify({ class: 'bulk', deadline: 10 }) === 'bulk' && T.classify({ class: 'story-key' }) === 'routine' && T.classify({ deadline: 5 }) === 'deadline-bound' && T.classify({}) === 'routine' && T.classify({ class: 'safety', deadline: 5 }) === 'safety', 'classify: deadline lifts only routine; unknown class is routine; safety and bulk stay');
  // Note: ids of the scenario never matter: an offer with a scenario-looking id and source sorts by metadata alone.
  const scen = S.offers(1e9).map((o) => o.offerId);
  ok(ord([mkO('E1', 'routine'), mkO('F9', 'safety'), mkO('A', 'bulk')]) === 'F9,E1,A' && scen.length > 0, 'story-looking ids carry no rank');
  ok(scen.every((id) => ord([mkO(id, 'bulk'), mkO('zz-new', 'routine')]) === 'zz-new,' + id && ord([mkO(id, 'routine'), mkO('zz-new', 'safety')]) === 'zz-new,' + id), 'the real scenario offer ids carry no rank either', scen);
  const scenSrc = S.offers(1e9).map((o) => o.sourceId);
  ok(scenSrc.every((s) => ord([mkO('b', 'routine', null, { sourceId: s }), mkO('a', 'safety', null, { sourceId: 'src.other' })]) === 'a,b'), 'the real scenario source ids carry no rank', scenSrc);

  // ---------------------------------------------------------------- B: chunking
  const store = Object.keys(O.services.RSTORES)[0];
  const def = { kind: 'actor', external: true, inputs: [], output: { kind: 'fx', format: 'raster' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never', defaultClass: 'routine' }, clockClass: 'plate' };
  S.define(Object.assign({ id: 'fx.t.one' }, def));
  S.define(Object.assign({ id: 'fx.t.two' }, def));
  const ras = (ord2, w, h, bits, extra) => Object.assign({ ordinal: ord2, kind: 'raster', raster: { w, h, bitsPerSample: bits } }, extra || {});
  const seedDs = (src, title, frames, extra) => S.seed(src, Object.assign({ producedAt: -5000, title, frames, class: 'routine', setSize: frames.length }, extra || {}));
  const big = seedDs('fx.t.one', 'big plate', [ras(1, 2048, 3072, 16)]);
  ok(big.bytes === 12582912, 'measured bytes of a 2048 x 3072 x 16 bit raster', big.bytes);
  const c0 = T.chunk(big, 8e6);
  ok(c0.chunks.length === 2 && c0.chunks[0].bytes === 8e6 && c0.chunks[1].bytes === 12582912 - 8e6, 'a 12.58 MB frame is split into 8.0 + 4.58 MB resumable parts', c0.chunks.map((c) => c.bytes));
  ok(c0.chunks.every((c) => c.bytes <= 8e6) && c0.chunks.reduce((a, c) => a + c.bytes, 0) === big.bytes, 'chunks never exceed the budget and add up to the measured bytes');
  const parts = c0.chunks.flatMap((c) => c.parts);
  ok(parts.length === 2 && parts[0].offset === 0 && parts[1].offset === 8e6 && parts.every((p) => p.ordinal === 1 && p.of === 12582912), 'parts cover the frame once, in order', parts);
  ok(c0.chunks[0].resumable === true, 'a split frame is marked resumable');
  const c1 = T.chunk(big, 5e6);
  ok(c1.chunks.length === 3 && c1.chunks.map((c) => c.bytes).join() === [5e6, 5e6, 2582912].join(), 'a changed budget changes the chunks', c1.chunks.map((c) => c.bytes));
  ok(T.chunk(big).chunks.length === 2, 'default budget is the configured 8 MB', T.chunk(big).chunks.map((c) => c.bytes));
  const many = seedDs('fx.t.two', 'three frames', [ras(1, 1000, 3000, 8), ras(2, 1000, 3000, 8), ras(3, 1000, 3000, 8), { ordinal: 4, kind: 'text', text: 'tail line ' + 'x'.repeat(90) }]);
  const cm = T.chunk(many, 8e6);
  ok(many.bytes === 9000100 && cm.chunks.length === 2 && cm.chunks[0].parts.map((p) => p.ordinal).join() === '1,2' && cm.chunks[1].parts.map((p) => p.ordinal).join() === '3,4' && cm.chunks[0].bytes === 6e6 && cm.chunks[1].bytes === 3000100, 'whole frames are packed in ordinal order; text bytes measured', cm.chunks.map((c) => [c.bytes, c.parts.map((p) => p.ordinal)]));
  ok(T.chunk(many, 20e6).chunks.length === 1 && T.chunk(many, 3000100).chunks.length === 3, 'budget 20 MB: one chunk; budget at a frame size: no split', [T.chunk(many, 20e6).chunks.length, T.chunk(many, 3000100).chunks.length]);
  // Note: an index frame lists refs; the referenced dataset is neither merged into it nor treated as received.
  const idx = seedDs('fx.t.two', 'index of the big plate', [{ ordinal: 1, kind: 'text', text: 'INDEX plate list', refs: [big.datasetId] }, { ordinal: 2, kind: 'text', text: 'free note' }]);
  const ci = T.chunk(idx, 8e6);
  const ix = ci.chunks.find((c) => c.refs && c.refs.length);
  ok(ix && ix.refs.join() === big.datasetId && ci.refs.join() === big.datasetId, 'the index chunk lists the refs of the retained dataset', ci);
  ok(ci.bytes === idx.bytes && ci.chunks.reduce((a, c) => a + c.bytes, 0) === idx.bytes && idx.bytes < 1000, 'the index chunk carries only its own measured bytes, never those of the referenced dataset', [ci.bytes, idx.bytes]);
  const idxOffer = S.offers(1e9).find((o) => o.datasetId === idx.datasetId);
  S.deliver(idxOffer.offerId, { t: 10, holder: store, via: 'fx', contact: 'C-fx', bytesReceived: idxOffer.bytes, complete: true });
  const qAfter = T.queue({ t: 1e9 });
  ok(qAfter.some((o) => o.datasetId === big.datasetId) && !qAfter.some((o) => o.datasetId === idx.datasetId), 'after the index is complete the referenced dataset is still queued and the index is not', qAfter.map((o) => o.datasetId));
  T.configure({ budgetBytes: 3e6 });
  ok(T.chunk(big).chunks.length === 5 && T.config().budgetBytes === 3e6, 'configure({budgetBytes}) changes chunking without code change', T.chunk(big).chunks.length);
  const pr = T.progress(S.offers(1e9).find((o) => o.datasetId === big.datasetId).offerId, { t: 1e9 });
  ok(pr && pr.chunks && pr.chunks.length === 5, 'progress lists the chunks of the configured budget', pr && pr.chunks && pr.chunks.length);
  T.configure({ budgetBytes: 8e6 });
  const plates = S.datasets().filter((d) => d.frames.some((f) => f.kind === 'raster' && f.bytes > 8e6));
  ok(plates.length >= 3 && plates.every((d) => T.chunk(d).chunks.map((c) => c.bytes).join() === [8e6, d.bytes - 8e6].join()), 'scenario bulk plates: 8.0 MB + remainder, real frame set delivered', plates.map((d) => T.chunk(d).chunks.map((c) => c.bytes)));
  ok(S.datasets().every((d) => T.chunk(d).chunks.every((c) => c.bytes <= 8e6)), 'no scenario dataset has a chunk above the budget');

  return fails.concat(await sim(directory, ok, W, O, mk));
}

// Note: C-015 AC3/5 receiver side: real receives on fresh worlds; the contact is an open opportunity handle, the receiver is switched on through its own settings.
const RXD = 'comms.receiver_b';
const DEST = 'records.incoming';
async function openContact(w, opts) {
  const O = w.sandbox.H.ops;
  const eq = O.equip.get(RXD);
  eq.impl.set('front_end', true, null); eq.impl.set('dish_track', true, null);
  if (opts && opts.bulk) eq.impl.set('bulk', 'after_essential', null);
  const c = O.op.create({ kind: 'OPP', device: 'comms.relay_a', status: 'running', flags: { open: true, opened: true }, data: { rateMbps: 5, band: 'Ka-2' } });
  const t = O.op.create({ device: RXD, member: 'transfer', args: {} });
  eq.impl.call('transfer', { contact: c.id, destination: (opts && opts.dest) || DEST }, t, undefined);
  const seen = { key: null, sizeMB: null, startMB: null, op: t, contact: c, maxMB: 0, steps: 0 };
  for (let i = 0; i < 400; i++) {
    await w.jump(20); seen.steps++;
    const x = O.services.state().rx;
    if (x.xfer && seen.key === null && x.xfer.key) { seen.key = x.xfer.key; seen.sizeMB = x.xfer.sizeMB; seen.startMB = x.xfer.startMB; }
    if (x.xfer) seen.maxMB = Math.max(seen.maxMB, x.xfer.gotMB);
    if (opts && opts.cutAtMB && x.xfer && x.xfer.gotMB >= opts.cutAtMB && c.status !== 'closed') O.op.update(c, { status: 'closed', flags: { open: false, closed: true } });
    if (!x.xfer && (t.status === 'done' || t.status === 'failed' || t.status === 'rejected')) break;
  }
  O.op.update(c, { status: 'closed', flags: { open: false, closed: true } });
  await w.jump(10);
  return seen;
}

async function sim(directory, ok, W0, O0, mk) {
  const fails = [];
  const rec = (O, id) => O.records.get(id);
  const MB = 1e6;
  // ---------------------------------------------------------------- C: the seeded E1 dataset is really received end to end
  {
    const w = await mk(); const O = w.sandbox.H.ops; const T = O.traffic;
    const first = T.queue({ t: O.clock.t })[0];
    const ds = O.sources.dataset(first.datasetId);
    ok(first && ds && ds.bytes === first.bytes && first.bytes > 4 * MB, 'the first queued offer is a seeded dataset with measured bytes', first && first.bytes);
    ok(O.equip.get(RXD).impl.read('relay_top').v === first.offerId, 'relay_top reads index 0 of the traffic order', O.equip.get(RXD).impl.read('relay_top'));
    const s = await openContact(w, {});
    ok(s.op.status === 'done', 'a real receive of the first seeded offer ends done', [s.op.status, s.op.error]);
    ok(s.key === first.offerId && Math.abs(s.sizeMB - first.bytes / MB) < 1e-9, 'transfer size is the measured offer bytes, not a table or default', [s.key, s.sizeMB, first.bytes]);
    ok(s.sizeMB !== 40, 'no 40 MB default size');
    const res = s.op.result || {};
    const r = res.record && rec(O, res.record);
    ok(r && res.fraction === 1 && r.contentId === ds.contentId && r.receipts && r.receipts.length === 1 && r.receipts[0].complete === true, 'the delivered record carries the dataset content id and one complete receipt', [res, r && r.receipts]);
    ok(r && !/unavailable/i.test(JSON.stringify(r.data).slice(0, 4000)), 'the record holds real content, no unavailable-package fallback text');
    const pg = T.progress(first.offerId, { t: O.clock.t });
    ok(pg && pg.state === 'complete' && pg.fraction === 1 && pg.chunks.every((c) => c.state === 'done'), 'progress of a delivered offer is complete with every chunk done', pg && [pg.state, pg.fraction]);
    ok(!T.queue({ t: O.clock.t }).some((o) => o.offerId === first.offerId), 'a complete offer leaves the queue');
  }
  // ---------------------------------------------------------------- D: an arbitrary urgent offer goes first; partial survives a lost contact and an urgent arrival
  {
    const w = await mk(); const O = w.sandbox.H.ops; const T = O.traffic; const S = O.sources;
    const named = T.queue({ t: O.clock.t })[0];
    S.define({ id: 'fx.t.urgent', kind: 'actor', external: true, inputs: [], output: { kind: 'fx', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never', defaultClass: 'routine' }, clockClass: 'plate' });
    const urgent = S.seed('fx.t.urgent', { producedAt: -1000, title: 'arbitrary urgent notice', class: 'urgent', frames: [{ ordinal: 1, kind: 'text', text: 'URGENT NOTICE ' + 'u'.repeat(200) }], setSize: 1 });
    const uo = S.offers(O.clock.t).find((o) => o.datasetId === urgent.datasetId);
    const q0 = T.queue({ t: O.clock.t });
    ok(q0[0].offerId === uo.offerId && q0[0].class === 'safety' && q0[1].offerId === named.offerId, 'an arbitrary urgent offer from a new source outranks the older named offer', q0.map((o) => [o.offerId, o.class]));
    ok(O.equip.get(RXD).impl.read('relay_top').v === uo.offerId && O.equip.get(RXD).impl.read('relay_top_rank').v === 0, 'relay_top and relay_top_rank follow the order');
    const s1 = await openContact(w, {});
    ok(s1.key === uo.offerId && s1.op.status === 'done', 'the receiver takes the urgent offer first', [s1.key, s1.op.status]);
    // Note: now the older offer is first again; cut the contact in the middle.
    const s2 = await openContact(w, { cutAtMB: 1.3 });
    ok(s2.key === named.offerId && s2.op.status === 'failed' && s2.op.error && s2.op.error.code === 'E-COM-0605', 'contact lost mid-transfer ends the job failed E-COM-0605', [s2.key, s2.op.status, s2.op.error && s2.op.error.code]);
    const x = O.services.state().rx;
    const kept = x.partial[named.offerId];
    ok(Number.isFinite(kept) && kept >= 1 && Math.abs(kept / 0.5 - Math.round(kept / 0.5)) < 1e-9 && kept <= s2.maxMB + 1e-9, 'the partial is kept at an acknowledged 0.5 MB block boundary', [kept, s2.maxMB]);
    const pr = T.progress(named.offerId, { t: O.clock.t });
    ok(pr.state === 'partial' && pr.receivedBytes > 0 && pr.chunks.some((c) => c.state === 'partial' || c.state === 'done'), 'progress shows partial with received chunk bytes', pr && [pr.state, pr.receivedBytes]);
    const rr = rec(O, s2.op.result.record);
    const present = rr ? rr.data.frames.filter((f) => f.state === 'present') : [];
    const dsN = S.dataset(named.datasetId);
    const wholeBytes = present.reduce((a, f) => a + f.bytes, 0);
    ok(rr && rr.receipts[0].complete === false && present.length > 0 && present.length < dsN.frames.length && rr.data.frames.length === dsN.frames.length && wholeBytes <= s2.maxMB * MB + 1, 'the partial record keeps whole received frames and marks the rest undelivered (no character slice)', rr && rr.data.frames.map((f) => [f.ordinal, f.state]));
    // Note: an urgent offer arrives while the partial waits: it goes first and the partial stays untouched.
    const urgent2 = S.seed('fx.t.urgent', { producedAt: -900, availableFrom: O.clock.t, title: 'second urgent notice', class: 'safety', frames: [{ ordinal: 1, kind: 'text', text: 'URGENT TWO ' + 'v'.repeat(200) }], setSize: 1 });
    const q1 = T.queue({ t: O.clock.t, partial: Object.fromEntries(Object.entries(x.partial).map(([k, v]) => [k, v * MB])) });
    ok(q1[0].datasetId === urgent2.datasetId && q1[1].offerId === named.offerId && q1[1].state === 'partial', 'an urgent arrival goes ahead of the partial offer, which stays partial', q1.slice(0, 3).map((o) => [o.offerId, o.state]));
    const s3 = await openContact(w, {});
    ok(s3.op.status === 'done' && s3.key !== named.offerId, 'the next contact serves the urgent arrival', [s3.key, s3.op.status]);
    ok(x.partial[named.offerId] === kept && T.progress(named.offerId, { t: O.clock.t }).receivedBytes >= kept * MB - 1, 'the partial of the older offer is kept after the urgent receive', [x.partial[named.offerId], kept]);
    const s4 = await openContact(w, {});
    ok(s4.key === named.offerId && Math.abs(s4.startMB - kept) < 1e-9 && s4.op.status === 'done', 'the following contact resumes the partial offer at its acknowledged bytes and completes it', [s4.key, s4.startMB, kept, s4.op.status]);
    const rf = rec(O, s4.op.result.record);
    ok(rf && rf.receipts[0].complete === true && rf.contentId === dsN.contentId, 'the resumed offer ends complete with the dataset content id', rf && rf.receipts);
  }
  // ---------------------------------------------------------------- E: every seeded dataset (E1, E2, carrier, repeat, 3 bulk plates) is delivered in real receives
  {
    const w = await mk(); const O = w.sandbox.H.ops; const T = O.traffic; const S = O.sources;
    const bulkOffers = T.offers({ t: O.clock.t }).filter((o) => o.class === 'bulk');
    ok(bulkOffers.length >= 3 && bulkOffers.every((o) => o.state === 'pending' && o.reason === T.reasons().bulk), 'bulk plates wait with their reason until bulk is requested', bulkOffers.map((o) => [o.state, o.reason]));
    const got = [];
    for (let i = 0; i < 12; i++) {
      const q = T.queue({ t: O.clock.t, bulk: true });
      if (!q.length) break;
      const s = await openContact(w, { bulk: true });
      got.push([s.key, s.op.status, s.sizeMB]);
      if (s.op.status !== 'done') break;
    }
    const all = S.offers(O.clock.t + 1e9);
    ok(all.length >= 7 && all.every((o) => o.completeAt !== null), 'every seeded offer, the carrier repeat included, is delivered complete by real receives', all.map((o) => [o.offerId, o.completeAt]).concat([got.length]));
    ok(got.every((g) => g[1] === 'done'), 'every receive ended done', got);
    const bulkGot = got.filter((g) => bulkOffers.some((o) => o.offerId === g[0]));
    ok(bulkGot.length === 3 && bulkGot.every((g) => Math.abs(g[2] - 12.583068) < 1e-6), 'the three bulk plates arrive with their measured size', bulkGot);
    const order = got.map((g) => g[0]);
    const lastEssential = Math.max(...order.map((k, i) => (bulkOffers.some((o) => o.offerId === k) ? -1 : i)));
    ok(order.findIndex((k) => bulkOffers.some((o) => o.offerId === k)) > lastEssential || lastEssential < 0, 'bulk plates are received after every non-bulk offer that was startable', order);
  }
  // ---------------------------------------------------------------- F: lifecycle: pending reasons, store full, deadline missed is an outcome, class unchanged
  {
    const w = await mk(); const O = w.sandbox.H.ops; const T = O.traffic; const S = O.sources;
    const plate = S.datasets().find((d) => d.frames.some((f) => f.kind === 'raster' && f.bytes > 8e6));
    const plateOffer = S.allOffers().find((o) => o.datasetId === plate.datasetId);
    const tight = T.offers({ t: O.clock.t, bulk: true, storeFreeBytes: 5 * MB }).find((o) => o.offerId === plateOffer.offerId);
    ok(tight.state === 'pending' && tight.reason === T.reasons().store && tight.unitBytes === 8 * MB, 'an indivisible unit above the free store is pending with the store reason', tight && [tight.state, tight.reason, tight.unitBytes]);
    const noc = T.offers({ t: O.clock.t, bulk: true, contactBytes: 3 * MB }).find((o) => o.offerId === plateOffer.offerId);
    ok(noc.state === 'pending' && noc.reason === T.reasons().contact, 'a unit above the contact budget is pending with the contact reason', noc && [noc.state, noc.reason]);
    const fut = S.define({ id: 'fx.t.dl', kind: 'actor', external: true, inputs: [], output: { kind: 'fx', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never', defaultClass: 'routine' }, clockClass: 'plate' });
    const dsl = S.seed('fx.t.dl', { producedAt: -400, title: 'deadline notice', frames: [{ ordinal: 1, kind: 'text', text: 'deadline notice ' + 'd'.repeat(100) }], setSize: 1, deadline: 100 });
    const dof = S.allOffers().find((o) => o.datasetId === dsl.datasetId);
    const early = T.offers({ t: 50 }).find((o) => o.offerId === dof.offerId);
    const late = T.offers({ t: 500 }).find((o) => o.offerId === dof.offerId);
    ok(early.class === 'deadline-bound' && early.missed === false && early.state === 'queued', 'before the deadline the offer is queued and deadline-bound', early && [early.class, early.state]);
    ok(late.missed === true && late.outcome === 'missed' && late.state === 'missed' && late.class === 'deadline-bound', 'after the deadline the outcome is missed and the class is unchanged', late && [late.class, late.state, late.outcome]);
    ok(T.queue({ t: 500 }).some((o) => o.offerId === dof.offerId), 'a missed offer is still received (late), not dropped');
    S.deliver(dof.offerId, { t: 600, holder: DEST, via: 'fx', contact: 'C-late', bytesReceived: dof.bytes, complete: true });
    const done = T.progress(dof.offerId, { t: 700 });
    ok(done.state === 'complete' && done.outcome === 'missed' && done.missed === true, 'a late delivery completes with the outcome missed', done && [done.state, done.outcome]);
    // Note: store full during a real receive: the job says which offer does not fit.
    const w2 = await mk(); const O2 = w2.sandbox.H.ops;
    const st = O2.services.RSTORES[DEST];
    const cap = st.capMB;
    st.capMB = 1;
    const small = await openContact(w2, {});
    ok(small.op.status === 'done' && small.sizeMB < 0.001, 'with 1 MB free only the small unit is started; the larger offers wait', [small.key, small.sizeMB, small.op.status]);
    const pend = O2.traffic.pending({ t: O2.clock.t, storeFreeBytes: 1e6 });
    ok(pend.filter((p) => p.reason === O2.traffic.reasons().store).length >= 2 && pend.every((p) => p.reason === O2.traffic.reasons().store || p.reason === O2.traffic.reasons().bulk), 'the offers that do not fit are pending with the store reason', pend.map((p) => [p.offerId, p.reason]));
    const s = await openContact(w2, {});
    st.capMB = cap;
    ok(s.op.status === 'failed' && s.op.error && s.op.error.code === 'E-COM-0606' && /does not fit|full/.test(s.op.error.detail), 'nothing fits: the receive fails with E-COM-0606 naming the unit that does not fit', s.op.error);
  }
  // ---------------------------------------------------------------- G: no scenario id in the policy and receiver wiring
  {
    const fs = require('node:fs'); const path = require('node:path');
    const dir = directory || path.join(__dirname, '../public/endurance/js');
    const code = fs.readFileSync(path.join(dir, TR), 'utf8');
    ok(!/\b(E1|E2|F9|A-?38|plate|carrier|relay_a|of-[0-9a-f]{6})\b/.test(code.replace(/\/\/ Note:.*$/gm, '')), 'the traffic policy file names no scenario dataset, source or offer id');
    const sv = fs.readFileSync(path.join(dir, SV), 'utf8');
    ok(!/package content unavailable/.test(sv) && !/\b40\b[^\n]*MB|MB[^\n]*\b40\b/.test(sv.slice(sv.indexOf('function rxStartPackage') - 200, sv.indexOf('function rxTick'))), 'the receiver has no unavailable-content fallback and no 40 MB default');
  }
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok traffic check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS(name), prefix: 'traffic-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
