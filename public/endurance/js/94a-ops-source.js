'use strict';
/* ==== 94a-ops-source.js ==== */
window.__halcyonFile = "94a-ops-source.js";
{ try {
// Note: C-027 sources and datasets: registered producers with declared input access, immutable datasets with provenance fixed at production, reception as a receipt, manifest and retransmission as data rules.
// Note: this file holds mechanism only; scenario data sits in the marked SCENARIO DATA regions at the end and registers through the public O.sources API.
(() => {
  const O = H.ops;
  if (!O) return;

  // ------------------------------------------------------------ tables (data, extendable through the API)
  // Note: clock classes: 1-sigma-style timing uncertainty in seconds per clock; registered by the data section.
  const CLOCKS = {};
  const OUT_KINDS = { at: 1, every: 1 };
  const RETENTION = { forever: 1, window: 1 };
  const RETRANSMIT = { afterCarrierComplete: 1, nextPass: 1, never: 1 };
  const CLAIM_FIELDS = ['author', 'signature', 'time', 'place'];
  const ENV_PREFIX = /^(env|world)\./;
  const REC_TYPE = 'RX_PACKAGE';

  const sources = new Map();
  const envs = new Map();
  const datasets = new Map();
  const seeded = new Set();
  const delivery = {};
  const lastK = {};
  const recvDefaults = { location: null, readAt: null, category: 'comms' };
  let seq = 0;

  const v = (msg) => new Error('V-SRC ' + msg);
  // Note: UTF-8 byte length without TextEncoder (worker, Node VM and page all work).
  function utf8(s) { let n = 0; s = String(s); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3); } return n; }
  const rasterBytes = (r) => Math.ceil(r.w * r.h * r.bitsPerSample / 8);
  // Note: bytes are measured from content: text length plus raster width x height x bits.
  const frameBytes = (f) => (f.state === 'absent' ? 0 : (f.text ? utf8(f.text) : 0) + (f.raster ? rasterBytes(f.raster) : 0));
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) deepFreeze(o[k]); }
    return o;
  }
  const cid = (x) => O.ident.contentId(x);
  const combine = (list) => { let s = 0; for (const c of list) { if (!Number.isFinite(CLOCKS[c])) return null; s += CLOCKS[c]; } return s; };

  // ------------------------------------------------------------ rendering (record text from frames; raster previews from features)
  function rasterRows(f, seedKey) {
    const W = 33, Hh = 9;
    const feats = (f.raster && f.raster.features) || [];
    const taken = new Set();
    const arc = feats.find((x) => x.kind === 'arc');
    if (arc) for (let x = 0; x < W; x++) { const y = Math.round(7.6 - 0.006 * (x - 16) * (x - 16)); if (y >= 0 && y < Hh) taken.add(x + ',' + y); }
    let s = parseInt(O.ident.hash(seedKey).slice(0, 8), 16) >>> 0;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const noise = Math.round(((f.raster && f.raster.noise) || 0) * 18);
    for (let i = 0; i < noise; i++) taken.add(Math.floor(rnd() * W) + ',' + Math.floor(rnd() * Hh));
    const rows = [];
    for (let y = 0; y < Hh; y++) { let line = ''; for (let x = 0; x < W; x++) line += taken.has(x + ',' + y) ? '.' : ' '; rows.push('  |' + line.replace(/\s+$/, '')); }
    return rows;
  }
  function frameLines(f, state, seedKey) {
    if (state === 'absent') return ['FRAME ' + f.ordinal + '   absent at source'];
    if (state === 'corrupt') return ['FRAME ' + f.ordinal + '   unreadable (corrupt at source)'];
    if (state === 'undelivered') return ['FRAME ' + f.ordinal + '   not received'];
    const out = f.text ? String(f.text).split('\n') : [];
    if (f.raster) {
      const r = f.raster;
      out.push('  raster ' + r.w + ' x ' + r.h + ' px, ' + r.bitsPerSample + ' bit, ' + (Math.round(rasterBytes(r) / 1e5) / 10) + ' MB' + (r.note ? ' · ' + r.note : ''));
      for (const x of r.features || []) if (x.kind === 'point') out.push('  candidate       point' + (x.offsetPx !== undefined ? ', ' + x.offsetPx + ' px above the terminator' : '') + (x.note ? ', ' + x.note : ''));
      if (r.preview) out.push(...rasterRows(f, seedKey + ':' + f.ordinal));
    }
    return out;
  }
  // Note: frames = [{ordinal, kind, text?, raster?, bytes, state}] with the state each frame has in this copy.
  function payloadOf(header, frames, setSize, receivedBytes, totalBytes, complete) {
    const lines = (header || []).slice();
    for (const f of frames) { lines.push(''); lines.push(...frameLines(f, f.state, header && header[0] || 'r')); }
    return {
      text: lines.join('\n'), header: (header || []).slice(), setSize,
      frames: frames.map((f) => { const r = { ordinal: f.ordinal, kind: f.kind, state: f.state, bytes: f.bytes }; if (f.raster) r.raster = f.raster; return r; }),
      sizeMB: Math.round(receivedBytes / 1e5) / 10, packageMB: Math.round(totalBytes / 1e5) / 10, complete, fraction: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 1,
    };
  }
  function datasetContent(d) {
    const fr = d.frames.map((f) => ({ ordinal: f.ordinal, kind: f.kind, text: f.text, raster: f.raster, bytes: f.bytes, state: f.state }));
    return { type: REC_TYPE, title: d.title, target: null, data: payloadOf(d.header, fr.map((f) => Object.assign({}, f, { text: f.state === 'present' ? f.text : undefined })), d.setSize, d.bytes, d.bytes, true) };
  }

  // ------------------------------------------------------------ sources
  const onboardRef = (ref) => !ENV_PREFIX.test(ref);
  function define(def) {
    const bad = (why) => ({ ok: false, diag: 'V-SRC', why });
    if (!def || !def.id) return bad('source needs an id');
    if (!['equipment', 'actor', 'environment'].includes(def.kind)) return bad('unknown source kind ' + def.kind);
    const inputs = Array.isArray(def.inputs) ? def.inputs.slice() : [];
    if (def.external === true) for (const ref of inputs) if (onboardRef(ref)) return bad('an external source cannot declare onboard input ' + ref);
    const em = def.emission || {};
    if (!em.when || !OUT_KINDS[em.when.kind]) return bad('emission.when.kind must be at|every');
    if (!em.retention || !RETENTION[em.retention.kind]) return bad('retention.kind must be forever|window');
    if (!RETRANSMIT[em.retransmit]) return bad('retransmit must be afterCarrierComplete|nextPass|never');
    if (!def.output || !def.output.kind) return bad('output.kind missing');
    if (!Number.isFinite(CLOCKS[def.clockClass])) return bad('unknown clock class ' + def.clockClass);
    sources.set(def.id, Object.assign({}, def, { inputs, external: def.external === true }));
    if (em.when.kind === 'every' && lastK[def.id] === undefined) lastK[def.id] = Math.floor(O.clock.t / em.when.periodS);
    return { ok: true, id: def.id };
  }
  function registerEnv(ref, fn, opts) { envs.set(ref, { fn, onboard: !!(opts && opts.onboard) }); }
  const deniedForExternal = (src, ref) => src.external && (onboardRef(ref) || (envs.get(ref) && envs.get(ref).onboard));
  // Note: the environment reader is the only handle a producer gets; it is frozen and answers declared refs only.
  function makeEnv(src, t, inputs) {
    const declared = new Set(src.inputs);
    return Object.freeze({
      read(ref) {
        if (!declared.has(ref) || deniedForExternal(src, ref)) throw new Error('V-SRC env read refused: ' + ref);
        const e = envs.get(ref);
        if (!e) throw v('no environment provider for ' + ref);
        const val = clone(e.fn(t));
        inputs.push({ ref, contentId: cid(val === undefined ? null : val) });
        return val;
      },
    });
  }
  function runModel(src, t, inputs) {
    if (typeof src.model !== 'function') throw v('source ' + src.id + ' has no model');
    return src.model(makeEnv(src, t, inputs || []), t);
  }

  // ------------------------------------------------------------ datasets
  function normFrame(f, producedAt) {
    const state = f.state === 'absent' || f.state === 'corrupt' ? f.state : 'present';
    const bytes = f.bytes !== undefined ? f.bytes : frameBytes(Object.assign({}, f, { state: 'present' }));
    const o = { ordinal: f.ordinal, kind: f.kind || (f.raster ? 'raster' : 'text'), state, refs: Array.isArray(f.refs) ? f.refs.slice() : [], bytes: state === 'absent' ? 0 : bytes };
    if (state === 'present') { if (f.text !== undefined) o.text = String(f.text); if (f.raster) o.raster = clone(f.raster); }
    else if (f.raster) o.raster = clone(f.raster);
    if (f.producedAt !== undefined) o.producedAt = f.producedAt;
    o.contentId = cid({ ordinal: o.ordinal, kind: o.kind, text: o.text, raster: o.raster, bytes: o.bytes, state: o.state });
    return o;
  }
  // Note: a claim is never verified here; verification belongs to evidence the ship holds.
  const claimOf = (c) => (c ? { value: c.value === undefined ? null : c.value, status: c.value === undefined || c.value === null ? 'unknown' : 'claimed' } : { value: null, status: 'unknown' });
  function claimsOf(spec, producedAt) {
    const out = {};
    for (const f of CLAIM_FIELDS) { const g = spec.claims && spec.claims[f]; out[f] = f === 'time' && !g ? claimOf({ value: producedAt }) : claimOf(g); }
    return out;
  }
  function build(src, spec, t, kind, inputs, extra) {
    const frames = (spec.frames || []).map((f) => normFrame(f, t));
    const em = src.emission;
    const d = {
      revision: 1, producer: src.id, producedAt: t, clockClass: src.clockClass,
      uncertaintyS: Number.isFinite(spec.uncertaintyS) ? spec.uncertaintyS : CLOCKS[src.clockClass],
      origin: { kind, producer: src.id, external: src.external },
      title: spec.title || src.id, header: Array.isArray(spec.header) ? spec.header.slice() : [], setSize: Number.isInteger(spec.setSize) ? spec.setSize : frames.length,
      frames, inputs: inputs || [], claims: claimsOf(spec, t), outputKind: src.output.kind, format: src.output.format || 'text',
      availableFrom: Number.isFinite(spec.availableFrom) ? spec.availableFrom : t,
      emission: { retention: clone(em.retention), retransmit: em.retransmit, class: spec.class || em.defaultClass || 'routine', deadline: Number.isFinite(spec.deadline) ? spec.deadline : null },
    };
    if (spec.repeat) d.repeat = { rule: spec.repeat.rule || em.retransmit, frames: (spec.repeat.frames || []).map((f) => normFrame(f, t)) };
    if (spec.supersedes && datasets.get(spec.supersedes)) { d.revision = datasets.get(spec.supersedes).revision + 1; d.supersedes = spec.supersedes; }
    if (extra) Object.assign(d, extra);
    d.bytes = frames.reduce((a, f) => a + f.bytes, 0);
    d.contentId = cid(datasetContent(d));
    d.datasetId = O.ident.stableId('ds', { producer: d.producer, producedAt: d.producedAt, contentId: d.contentId, revision: d.revision });
    return d;
  }
  function register(d, isSeed) {
    if (datasets.has(d.datasetId)) return datasets.get(d.datasetId);
    deepFreeze(d);
    datasets.set(d.datasetId, d);
    if (isSeed) seeded.add(d.datasetId);
    return d;
  }
  // Note: produce is the only way a produced dataset appears; it reads the environment at time t, never onboard state.
  function produce(sourceId, t, make) {
    const src = sources.get(sourceId);
    if (!src) throw v('unknown source ' + sourceId);
    const inputs = [];
    const spec = typeof make === 'function' ? make(makeEnv(src, t, inputs), t) : runModel(src, t, inputs);
    if (!spec) throw v('producer returned nothing');
    return register(build(src, spec, t, 'produced', inputs));
  }
  // Note: seeded history is typed historical: produced at or before the run start, no inputs.
  function seed(sourceId, spec) {
    const src = sources.get(sourceId);
    if (!src) throw v('unknown source ' + sourceId);
    if (!(spec.producedAt <= 0)) throw v('seeded datasets must be produced at or before the run start');
    return register(build(src, spec, spec.producedAt, 'historical', []), true);
  }
  const verify = (id) => { const d = datasets.get(id); return !!d && cid(datasetContent(d)) === d.contentId && d.frames.every((f) => cid({ ordinal: f.ordinal, kind: f.kind, text: f.text, raster: f.raster, bytes: f.bytes, state: f.state }) === f.contentId); };
  function manifest(id) {
    const d = datasets.get(id);
    if (!d) return null;
    const pick = (s) => d.frames.filter((f) => f.state === s).map((f) => f.ordinal);
    return { datasetId: id, setSize: d.setSize, present: pick('present'), corrupt: pick('corrupt'), absent: pick('absent'), bytes: d.bytes };
  }
  function text(id, opts) {
    const d = datasets.get(id);
    if (!d) return null;
    const keep = opts && Array.isArray(opts.frames) ? new Set(opts.frames) : null;
    return payloadOf(d.header, d.frames.filter((f) => !keep || keep.has(f.ordinal)).map((f) => ({ ordinal: f.ordinal, kind: f.kind, text: f.text, raster: f.raster, bytes: f.bytes, state: f.state })), d.setSize, d.bytes, d.bytes, true).text;
  }

  // ------------------------------------------------------------ offers, delivery, retransmission
  const offerIdOf = (d) => 'of-' + O.ident.hash(d.datasetId).slice(0, 12);
  function offerOf(d) {
    const dl = delivery[d.datasetId] || {};
    return {
      offerId: offerIdOf(d), datasetId: d.datasetId, sourceId: d.producer, contentId: d.contentId, bytes: d.bytes, frames: d.frames.map((f) => f.ordinal),
      createdAt: d.producedAt, availableFrom: d.availableFrom, metadata: { class: d.emission.class, deadline: d.emission.deadline },
      partialBytes: dl.partialBytes || 0, completeAt: dl.completeAt === undefined ? null : dl.completeAt, repeat: !!d.carrier, carrier: d.carrier || null,
    };
  }
  function offers(t) {
    const out = [];
    for (const d of datasets.values()) {
      if (d.availableFrom > t) continue;
      if (d.emission.retention.kind === 'window' && t > d.availableFrom + d.emission.retention.windowS) continue;
      out.push(offerOf(d));
    }
    return out.sort((a, b) => a.availableFrom - b.availableFrom || (a.datasetId < b.datasetId ? -1 : 1));
  }
  // Note: every dataset as an offer, whatever its availability or retention; the traffic policy decides what is startable.
  const allOffers = () => [...datasets.values()].map(offerOf).sort((a, b) => a.availableFrom - b.availableFrom || (a.datasetId < b.datasetId ? -1 : 1));
  const byOffer = (offerId) => { for (const d of datasets.values()) if (offerIdOf(d) === offerId) return d; return null; };
  function setPartial(offerId, bytes) {
    const d = byOffer(offerId);
    if (!d) return null;
    const dl = delivery[d.datasetId] || (delivery[d.datasetId] = {});
    dl.partialBytes = Math.max(dl.partialBytes || 0, Math.min(bytes, d.bytes));
    return dl.partialBytes;
  }
  // Note: a completely received carrier releases its common retransmission: the repeat keeps the carrier's production time and identity facts.
  function makeRepeat(ds, t) {
    const src = sources.get(ds.producer);
    const base = src || { id: ds.producer, clockClass: ds.clockClass, external: ds.origin.external, output: { kind: ds.outputKind, format: ds.format }, emission: { retention: ds.emission.retention, retransmit: 'never', defaultClass: ds.emission.class } };
    const spec = { title: ds.title + ' · repeat', header: ds.header, frames: ds.repeat.frames, setSize: ds.setSize, claims: ds.claims, uncertaintyS: ds.uncertaintyS, class: ds.emission.class, availableFrom: t };
    const d = build(base, spec, ds.producedAt, ds.origin.kind, [], { carrier: ds.datasetId });
    return register(d, false);
  }
  function deliver(offerId, rc) {
    const ds = byOffer(offerId);
    if (!ds || !rc) return null;
    const t = Number.isFinite(rc.t) ? rc.t : O.clock.t;
    const src = sources.get(ds.producer) || null;
    const frames = ds.frames;
    const recvd = Number.isFinite(rc.bytesReceived) ? rc.bytesReceived : ds.bytes;
    const complete = rc.complete === true || recvd >= ds.bytes - 1e-6;
    let cum = 0;
    const fr = frames.map((f) => {
      cum += f.bytes !== undefined ? f.bytes : frameBytes(f);
      const got = complete || cum <= recvd + 1e-6;
      const st = f.state === 'absent' ? 'absent' : f.state === 'corrupt' && got ? 'corrupt' : got ? 'present' : 'undelivered';
      return { ordinal: f.ordinal, kind: f.kind || 'text', text: st === 'present' ? f.text : undefined, raster: f.raster, bytes: f.bytes !== undefined ? f.bytes : frameBytes(f), state: st };
    });
    const count = (s) => fr.filter((f) => f.state === s).length;
    const frac = complete ? 1 : Math.max(0, Math.min(0.9999, recvd / Math.max(1, ds.bytes)));
    const data = payloadOf(ds.header, fr, ds.setSize, complete ? ds.bytes : recvd, ds.bytes, complete);
    const title = (complete ? '' : '[partial ' + Math.round(frac * 100) + ' %] ') + ds.title;
    const content = { type: REC_TYPE, title, target: null, data };
    const partialId = cid(content);
    if (complete && partialId !== ds.contentId) throw v('delivered content differs from dataset ' + ds.datasetId);
    const contentId = complete ? ds.contentId : partialId;
    const clk = rc.receiverClock || 'receiver';
    const receipt = {
      t, holder: rc.holder === undefined ? null : rc.holder, via: rc.via === undefined ? null : rc.via, contact: rc.contact === undefined ? null : rc.contact,
      uncertaintyS: ds.uncertaintyS === null || !Number.isFinite(CLOCKS[clk]) ? null : ds.uncertaintyS + CLOCKS[clk], complete, fraction: frac,
      frames: { present: count('present'), corrupt: count('corrupt'), missing: count('absent') + count('undelivered') },
    };
    const id = 'records.incoming.' + O.ident.stableId('rx', { producer: ds.producer, producedAt: ds.producedAt, contentId, revision: ds.revision }).slice(0, 13) + '_' + String(++seq).padStart(3, '0');
    const loc = rc.location !== undefined ? rc.location : recvDefaults.location;
    const readAt = rc.readAt !== undefined ? rc.readAt : recvDefaults.readAt;
    const rec = O.services.addRecord({
      id, type: REC_TYPE, title, category: recvDefaults.category, location: loc, readAt, data, datasetId: ds.datasetId,
      copies: [{ store: rc.holder, ok: true, t }], provenance: { source: ds.producer, t, note: 'received on contact ' + (rc.contact === undefined ? '?' : rc.contact) + (complete ? '' : ' · incomplete') },
      producedAt: ds.producedAt, producedUncertaintyS: ds.uncertaintyS, origin: { kind: 'received', producer: ds.producer, external: src ? src.external : ds.origin.external },
      contentId, revision: ds.revision, supersedes: ds.supersedes, claims: clone(ds.claims), receipts: [],
    });
    O.records.receive(rec.id, receipt);
    const dl = delivery[ds.datasetId] || (delivery[ds.datasetId] = {});
    // Note: a cut offer resumes at the last acknowledged block edge, the same traffic config block size the receiver uses.
    const blk = O.traffic && O.traffic.config ? O.traffic.config().ackBlockBytes : 0;
    const edge = complete || !(blk > 0) ? recvd : Math.floor(recvd / blk + 1e-9) * blk;
    dl.partialBytes = Math.max(dl.partialBytes || 0, Math.min(edge, ds.bytes));
    dl.deliveries = (dl.deliveries || 0) + 1;
    if (complete && dl.completeAt === undefined) {
      dl.completeAt = t;
      const rule = (ds.repeat && ds.repeat.rule) || ds.emission.retransmit;
      if (rule === 'afterCarrierComplete' && ds.repeat && ds.repeat.frames.length) makeRepeat(ds, t);
    }
    return rec;
  }

  // ------------------------------------------------------------ provenance view (ready rows for the record UI)
  function view(recordId) {
    const r = O.records.get(recordId);
    if (!r) return null;
    const rows = [];
    const o = r.origin || { kind: 'unknown', producer: null, external: false };
    const row = (label, value, status) => rows.push({ label, value, status });
    row('Source', (o.producer || 'unknown') + (o.producer ? (o.external ? ' (external)' : ' (onboard)') : ''), o.producer ? 'declared' : 'unknown');
    row('Origin', o.kind, o.kind === 'unknown' ? 'unknown' : 'recorded');
    const u = Number.isFinite(r.producedUncertaintyS) ? ' ± ' + r.producedUncertaintyS + ' s' : '';
    row('Produced at', Number.isFinite(r.producedAt) ? O.clock.fmt(r.producedAt) + u : 'unknown', Number.isFinite(r.producedAt) ? (o.kind === 'historical' ? 'historical' : 'recorded') : 'unknown');
    const last = (r.receipts || [])[(r.receipts || []).length - 1];
    row('Received at', last ? O.clock.fmt(last.t) + (Number.isFinite(last.uncertaintyS) ? ' ± ' + last.uncertaintyS.toFixed(2) + ' s' : '') + (last.complete ? '' : ' · ' + Math.round(last.fraction * 100) + ' % received') : 'not received', last ? (last.complete ? 'complete' : 'partial') : 'none');
    row('Content id', r.contentId, O.records.verify(r.id) ? 'verified' : 'mismatch');
    const hs = O.records.holders(r.id);
    row('Copy held', hs.length ? hs.map((h) => h.store + (h.ok ? '' : ' (lost)')).join(', ') : 'none', !hs.length ? 'none' : hs.some((h) => h.ok) ? (hs.every((h) => h.ok) ? 'held' : 'degraded') : 'lost');
    if (r.location) row('Consult at', r.location, 'declared');
    const fs = r.data && Array.isArray(r.data.frames) ? r.data.frames : null;
    if (fs) { const c = (s) => fs.filter((f) => f.state === s).length; row('Frames', c('present') + ' present, ' + c('corrupt') + ' corrupt, ' + c('absent') + ' absent, ' + c('undelivered') + ' undelivered of ' + (r.data.setSize || fs.length), c('corrupt') + c('absent') + c('undelivered') ? 'degraded' : 'complete'); }
    for (const k of Object.keys(r.claims || {})) row('Claim: ' + k, r.claims[k].value === null ? 'none' : String(r.claims[k].value), r.claims[k].status);
    return { rows, frames: fs ? fs.map((f) => ({ ordinal: f.ordinal, kind: f.kind, state: f.state, bytes: f.bytes })) : [] };
  }

  // ------------------------------------------------------------ autonomous production and persistence
  function tick() {
    for (const src of sources.values()) {
      const w = src.emission.when;
      if (w.kind !== 'every' || typeof src.model !== 'function' || !(w.periodS > 0)) continue;
      const k = Math.floor(O.clock.t / w.periodS);
      while (lastK[src.id] < k) { lastK[src.id]++; try { produce(src.id, lastK[src.id] * w.periodS, null); } catch (e) { H.warn('source ' + src.id + ': ' + e.message); } }
    }
  }
  O.persist.register('sources', {
    save: () => ({
      v: 1, seq, delivery: clone(delivery), lastK: clone(lastK),
      datasets: [...datasets.values()].filter((d) => !seeded.has(d.datasetId)).map((d) => clone(d)),
      defs: [...sources.values()].map((s) => { const c = Object.assign({}, s); delete c.model; return clone(c); }),
    }),
    load(d) {
      for (const id of [...datasets.keys()]) if (!seeded.has(id)) datasets.delete(id);
      for (const x of d.datasets || []) datasets.set(x.datasetId, deepFreeze(x));
      for (const k of Object.keys(delivery)) delete delivery[k];
      Object.assign(delivery, d.delivery || {});
      for (const k of Object.keys(lastK)) delete lastK[k];
      Object.assign(lastK, d.lastK || {});
      for (const s of d.defs || []) if (!sources.has(s.id)) sources.set(s.id, s);
      seq = d.seq || 0;
    },
  });
  O.audit.register('sources', { list: () => [...sources.values()], required: ['id', 'kind', 'external', 'inputs', 'output.kind', 'emission.when.kind', 'emission.retention.kind', 'emission.retransmit', 'clockClass'], check: (s) => (s.external ? s.inputs.filter(onboardRef).map((r) => 'external input ' + r) : []) });
  O.audit.register('datasets', {
    list: () => [...datasets.values()].map((d) => Object.assign({ id: d.datasetId }, d)),
    required: ['datasetId', 'contentId', 'producer', 'producedAt', 'uncertaintyS', 'origin.kind', 'origin.external', 'bytes', 'revision', 'frames', 'inputs'],
    check: (d) => { const p = []; if (!verify(d.datasetId)) p.push('content id does not verify'); if (d.origin.kind === 'historical' && !(d.producedAt <= 0 && d.inputs.length === 0)) p.push('historical dataset with later time or inputs'); return p; },
  });

  O.sources = {
    define, registerEnv, produce, seed, verify, manifest, text, offers, allOffers, setPartial, deliver,
    dataset: (id) => datasets.get(id) || null,
    datasets: () => [...datasets.values()],
    source: (id) => sources.get(id) || null,
    list: () => [...sources.values()],
    received: (id) => (delivery[id] && delivery[id].completeAt !== undefined ? { t: delivery[id].completeAt } : null),
    clockClasses: () => Object.assign({}, CLOCKS),
    clockClass(name, s) { if (!Number.isFinite(s) || s < 0) throw v('clock class needs seconds'); CLOCKS[name] = s; },
    combineUncertainty: combine,
    receiveDefaults(d) { Object.assign(recvDefaults, d || {}); },
    scenario: {},
    tick,
  };
  O.provenance = { view };

  // ============================================================ DATA SECTION (scenario data; registered through O.sources only)
  const at = (day, h, m = 0, s = 0) => (day - O.clock.epochDay) * 86400 + h * 3600 + m * 60 + s - Math.round(O.clock.epochHour * 3600);
  const P = (lines) => lines.join('\n');

  // Note: SCENARIO DATA begin clock-classes
  const CLOCK_CLASSES = { 'ship.ctl': 0.005, receiver: 0.02, plate: 0.05, 'g2.ingress': 0.5 };
  // Note: SCENARIO DATA end clock-classes

  // Note: SCENARIO DATA begin sources
  const SOURCES = [
    { id: 'src.relay_a.forward', kind: 'equipment', external: true, inputs: [], output: { kind: 'relay-archive', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'afterCarrierComplete', defaultClass: 'routine' }, clockClass: 'g2.ingress', path: { signal: 'relay forward queue', protocol: 'relay A forward', via: 'receiver B' } },
    { id: 'src.endpoint_7f.plates', kind: 'actor', external: true, inputs: [], output: { kind: 'plate', format: 'raster' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never', defaultClass: 'bulk' }, clockClass: 'plate', path: { signal: 'relay forward queue', protocol: 'relay A forward', via: 'receiver B' } },
  ];
  // Note: SCENARIO DATA end sources

  // Note: SCENARIO DATA begin datasets
  const HDR = (block, frames, extra) => ['ROUTING   buoy gateway G-2 → relay A forward · ' + block, 'ORIGIN    endpoint 7F (not in ship registry)', 'FRAMES    ' + frames].concat(extra || []);
  const BULK_LINE = 'BULK      full-resolution plates TL-118 … TL-120 held at relay A as optional bulk blocks · sent only on request (COM_RX bulk)';
  const PLATES = [['TL-118', 204, 0], ['TL-119', 205, 1], ['TL-120', 209, 2]];
  function seedScenario() {
    const ingress = at(210, 2, 40, 0);
    // E1: compact essential form of block 7F-0412 (frames 1, 2, 5; plate previews stacked as one raster).
    O.sources.seed('src.relay_a.forward', {
      producedAt: ingress, title: 'RX · relay A forward · frames 1, 2, 5 of 11', class: 'deadline', setSize: 11,
      header: HDR('block 7F-0412', '1, 2, 5 of 11 received · 3, 4 missing at relay', ['FORMAT    Endurance science archive frame, revision 6 · text, headers and reduced previews (essential)', BULK_LINE]),
      claims: { author: { value: 'endpoint 7F' } },
      frames: [
        { ordinal: 1, kind: 'text', text: P(['FRAME 1   index header', '  set name        CALLIOPE-3 / THALIA LIMB SERIES', '  requested by    P. IONESCU · request R-0931 · D203 22:40', '  delivery        by relay, on schedule']) },
        { ordinal: 2, kind: 'raster', text: P(['FRAME 2   plate list (excerpt)', '  TL-118  Thalia south limb   exposure 40 s   D204', '  TL-119  Thalia south limb   exposure 40 s   D205', '  TL-120  Thalia south limb   exposure 40 s   D209']), raster: { w: 1280, h: 4800, bitsPerSample: 8, note: 'three reduced previews', features: [{ kind: 'arc' }], preview: true, noise: 0.3 } },
        { ordinal: 5, kind: 'text', text: P(['FRAME 5   operator note (text, truncated at relay)', '  "…same position on all three plates. It is not on our side of the', '  optics. Asked Julien to hold the next window for the full set and', '  to keep the relay forward open. If this arrives after we']) },
      ],
    });
    // E2: compact essential set of blocks 7F-0413 .. 7F-0415 (frame 9 failed CRC at relay ingress and is repeated after this set is completely received).
    const crew = (O.content && O.content.CREW) || [];
    const names = crew.map((c) => c.name + (/child/.test(c.role) ? ' (' + c.role.replace('child, age ', '') + ')' : ''));
    const rows = [];
    for (let i = 0; i < names.length; i += 3) rows.push('  ' + names.slice(i, i + 3).map((n) => String(n).padEnd(26)).join('').trimEnd());
    const ingressRow = (block, stamp, mb, secs) => '  ' + block.padEnd(11) + stamp.padEnd(25) + 'acoustic modem'.padEnd(16) + 'none seen'.padEnd(12) + mb + ' MB in ' + secs + ' s';
    O.sources.seed('src.relay_a.forward', {
      producedAt: ingress + 2.3, title: 'RX · relay A forward · frames 3–11 of 11 · essential set', class: 'deadline', setSize: 11,
      header: HDR('blocks 7F-0413 … 7F-0415 (essential set)', '3, 4, 5 (tail), 6, 7, 8, 10, 11 of 11 · 9 failed CRC at relay ingress', ['FORMAT    Endurance science archive frame, revision 6 · text, headers and reduced previews', BULK_LINE]),
      claims: { author: { value: 'endpoint 7F' }, signature: { value: 'present, key not in keyring' } },
      frames: [
        { ordinal: 3, kind: 'raster', text: P(['FRAME 3   plate TL-120, reduced preview (optical)', '  target   Thalia south limb, 1.8 px above terminator', '  source   point, unresolved, steady over 40 s', '  radio    relay A housekeeping receiver, same interval: narrow emission at the', '           1.42 GHz band edge from the direction of Thalia, not thermal']), raster: { w: 1700, h: 2200, bitsPerSample: 16, note: 'reduced preview TL-120', features: [{ kind: 'arc' }, { kind: 'point', offsetPx: 1.8, note: 'steady over 40 s' }], preview: true, noise: 0.1 } },
        { ordinal: 4, kind: 'text', text: P(['FRAME 4   relay A housekeeping', '  forward queue   3 blocks held for Endurance since D210 03:10', '  retries         Endurance receiver B did not acknowledge']) },
        { ordinal: 5, kind: 'text', text: P(['FRAME 5   operator note, tail (relay A retained the truncated remainder)', '  "…If this arrives after we have gone, keep taking the plates. The index', '  comes before the plate. Take the plate at the pulse, with the calibration', '  stars before and after, the way we always do, and the missing frame', '  follows. Write down which comes first. — P."']) },
        { ordinal: 6, kind: 'text', text: P(['FRAME 6   crew message header only (body not in this set)', '  from     A. OKAFOR', '  to       ALL HANDS · copy Haven D', '  subject  "Tonight, briefing room. Bring the children."', '  sent     D209 20:12']) },
        { ordinal: 7, kind: 'text', text: P(['FRAME 7   docking port log extract', '  port B   cycle requested   D210 03:02   by ctl.docking (local)', '  port B   inner hatch open  D210 03:05', '  port B   outer hatch       no record']) },
        { ordinal: 8, kind: 'text', text: P(['FRAME 8   dosimetry summary, Haven A badges', '  badges read           26 of 26 adult', '  last read             D210 02:58', '  dose since D209 18:00 within normal range']) },
        { ordinal: 9, kind: 'text', state: 'corrupt', text: 'FRAME 9   CRC failed at relay ingress (G-2 → relay A) · block 7F-0414/9 stored as received' },
        { ordinal: 10, kind: 'text', text: P(['FRAME 10  schedule (text)', '  window     every relay pass while geometry permits', '  listen     receiver B, band Ka-2', '  reply      not requested']) },
        { ordinal: 11, kind: 'text', text: P(['FRAME 11  closing block', '  "Frame 9 will be repeated."', '  signature field present · signature key not in ship keyring', '', 'G-2 INGRESS LOG · buoy modem log, forwarded with relay A housekeeping · buoy clock ±0.5 s',
          '  ' + 'block'.padEnd(11) + 'ingress (buoy clock)'.padEnd(25) + 'port'.padEnd(16) + 'carrier'.padEnd(12) + 'size / duration',
          ingressRow('7F-0101', 'D201 04:00:00.0', '2.1', '0.3'), ingressRow('7F-0102', 'D205 16:00:00.0', '18.4', '0.6'), ingressRow('7F-0104', 'D208 11:20:00.0', '96.0', '1.4'), ingressRow('7F-0109', 'D209 15:20:00.0', '61.3', '0.9'),
          ingressRow('7F-0412', 'D210 02:40:00.0', '41.6', '0.8'), ingressRow('7F-0413', 'D210 02:40:00.8', '58.2', '0.9'), ingressRow('7F-0414', 'D210 02:40:01.7', '37.9', '0.6'), ingressRow('7F-0415', 'D210 02:40:02.3', '22.4', '0.4'),
          '  registry lookup: 1A = G-2, 21–29 = floats F-1…F-9, 31 = probe OP-3 · 7F: not assigned', '  modem channel (COMMS-ENDPOINTS §3): 9–14 kHz carrier, about 12 kbit/s']) },
      ],
      repeat: {
        rule: 'afterCarrierComplete',
        frames: [{ ordinal: 9, kind: 'text', text: P([
          'FRAME 9   briefing, D209 21:00–22:20 · read into the archive by J. Moreau',
          '  1. The 7F index lists our own plates before we take them. TL-120 came after', '     its listing. Julien sent nothing with that request number.',
          '  2. The shelf pulse, the tone some of us hear and the point on Thalia\'s limb', '     keep the same forty minutes. Nadia thinks they are one thing seen three', '     ways. Samir will not guess what it is, and neither will I.',
          '  3. What comes through it is ours: our format, our request numbers, our names.', '     It carries records. Julien thinks it can carry more than records.',
          '  4. Vote: 28 for, 2 abstaining (M. Lindqvist, O. Walsh), none against.', '     We go together. Children with their parents.',
          '  5. From Haven A, at the pulse, D210 03:00. Port B is the contingency only if', '     Haven A fails: W. Hale opens its inner hatch as the check, the outer hatch', '     stays closed under its seal.',
          '  6. Endurance stays running: lights on, watch schedule running, receiver B on', '     relay A. That is how we find the way back, and how anyone can reach us.',
          '', 'DEPARTURE ACCOUNT · Haven A board order, 30 of 30'].concat(rows, ['', '  "If you are reading this, somebody kept the watch. Thank you. — A. Okafor"', '', 'SIGNATURE  field present · signature key not in ship keyring'])) }],
      },
    });
    // Bulk plates: full-resolution raw plates held at relay A, sent on request only (class bulk).
    for (const [id, day, k] of PLATES) {
      O.sources.seed('src.endpoint_7f.plates', {
        producedAt: at(day, 12), uncertaintyS: 43200, class: 'bulk', title: 'RX · relay A forward · plate ' + id + ' full resolution (bulk)', setSize: 1,
        header: ['ROUTING   buoy gateway G-2 → relay A forward · bulk block 7F-0412/' + id, 'ORIGIN    endpoint 7F (not in ship registry)', 'FORMAT    Endurance science archive plate, revision 6 · raw, 2048 × 3072 px, 16 bit, lossless'],
        claims: { author: { value: 'P. Ionescu (request R-0931)' }, time: { value: at(day, 12) } },
        frames: [{ ordinal: 1, kind: 'raster', text: P(['PLATE ' + id + ' · Thalia south limb · exposure 40 s · D' + day + ' · request R-0931 (P. Ionescu)', '  instrument      science.telescope (observatory, despun platform)']), raster: { w: 2048, h: 3072, bitsPerSample: 16, note: 'raw, lossless', features: [{ kind: 'arc' }, { kind: 'point', offsetPx: 1.8, note: 'unresolved, steady over 40 s' }], preview: true, noise: 0.1 * (k + 1) } }],
      });
    }
    // Carrier and index: what a pass holds when nothing else is queued.
    O.sources.seed('src.relay_a.forward', {
      producedAt: ingress + 2.3, title: 'RX · relay A forward · carrier and index only', class: 'routine', setSize: 1,
      header: ['ROUTING   relay A forward', 'ORIGIN    endpoint 7F (not in ship registry)', 'FRAMES    none queued · index repeats block 7F-0415'],
      frames: [{ ordinal: 1, kind: 'text', text: 'NOTE      frame 9 repeat not present in this pass' }],
    });
  }
  // Note: SCENARIO DATA end datasets

  // Note: SCENARIO DATA begin reception-defaults
  const RECEIVE_DEFAULTS = { location: 'Operations Centre · COMMS', readAt: ['term.ops.main', 'term.ops.alt', 'term.comms.prog', 'info.haven', 'info.labs', 'info.medical'], category: 'comms' };
  // Note: SCENARIO DATA end reception-defaults

  H.addModule({
    name: 'ops-source',
    order: 99.2,
    headless: true,
    label: 'Sources and datasets',
    init() {
      for (const [k, s] of Object.entries(CLOCK_CLASSES)) O.sources.clockClass(k, s);
      O.sources.receiveDefaults(RECEIVE_DEFAULTS);
      for (const s of SOURCES) { const r = O.sources.define(s); if (!r.ok) H.error('source ' + s.id + ': ' + r.why); }
      seedScenario();
      O.onTick('record', tick, 60, 'sources');
      if (O.native && O.native.declare) O.native.declare('record:sources', 'runtime', 'Registered sources produce datasets on their own emission schedule; nothing aboard feeds them.', 'sources');
    },
  });
})();
} catch (e) { __halcyonFileError("94a-ops-source.js", e); } }
