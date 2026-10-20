'use strict';
/* ==== 94b-ops-traffic.js ==== */
window.__halcyonFile = "94b-ops-traffic.js";
{ try {
// Note: C-028 transfer traffic: one metadata-driven policy orders offers, a configurable budget chunks datasets, and each offer has an honest lifecycle.
// Note: this file holds mechanism only; it names no dataset, source or story id. The numbers and class names sit in the marked DATA SECTION at the end.
(() => {
  const O = H.ops;
  if (!O) return;

  // ------------------------------------------------------------ tables (data; the data section fills them through configure)
  const cfg = { budgetBytes: 8e6, ackBlockBytes: 5e5 };
  let CLASSES = [];
  let PROMOTE = [];
  const REASONS = { notYet: 'not yet available', bulk: 'bulk not requested', store: 'store full', contact: 'bytes > contact budget' };
  const aliasOf = new Map();
  const rankOf = new Map();

  function setClasses(list, promote) {
    CLASSES = list.map((c) => Object.assign({}, c, { aliases: (c.aliases || []).concat([c.id]) }));
    PROMOTE = (promote || []).slice();
    aliasOf.clear(); rankOf.clear();
    for (const c of CLASSES) { rankOf.set(c.id, c.rank); for (const a of c.aliases) aliasOf.set(a, c.id); }
  }
  const fin = (x) => typeof x === 'number' && Number.isFinite(x);

  // ------------------------------------------------------------ classify and order (pure; metadata only)
  // Note: class comes from the offer metadata; a finite deadline lifts the promotable classes; an unknown class name is the default class.
  function classify(meta) {
    const m = meta || {};
    const base = aliasOf.get(String(m.class)) || CLASSES.find((c) => c.default).id;
    if (PROMOTE.includes(base) && fin(m.deadline)) return CLASSES.find((c) => c.deadlineClass).id;
    return base;
  }
  const metaOf = (o) => Object.assign({ class: o.class, deadline: o.deadline }, o.metadata || {});
  const partialOf = (o, ctx) => {
    const p = ctx && ctx.partial && ctx.partial[o.offerId];
    return fin(p) ? p : (o.partialBytes || 0);
  };
  // Note: key = (class rank, deadline or +Inf, partial first, createdAt, offerId); nothing else enters it.
  function keyOf(o, ctx) {
    const m = metaOf(o);
    return [rankOf.get(classify(m)), fin(m.deadline) ? m.deadline : Infinity, partialOf(o, ctx) > 0 ? 0 : 1, fin(o.createdAt) ? o.createdAt : Infinity, String(o.offerId)];
  }
  function cmpKey(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }
  function order(offers, ctx) {
    const keyed = (offers || []).map((o) => ({ o, k: keyOf(o, ctx) }));
    keyed.sort((a, b) => cmpKey(a.k, b.k));
    return keyed.map((x) => x.o);
  }

  // ------------------------------------------------------------ chunking
  // Note: whole frames are packed in ordinal order; a frame above the budget is split into resumable parts; refs are listed, never merged.
  function chunk(ds, budgetBytes) {
    const B = fin(budgetBytes) && budgetBytes > 0 ? Math.floor(budgetBytes) : cfg.budgetBytes;
    const frames = (ds.frames || []).slice().sort((a, b) => a.ordinal - b.ordinal);
    const chunks = [];
    let cur = null;
    const open = () => { cur = { index: chunks.length, kind: 'data', bytes: 0, parts: [], refs: [], resumable: false }; chunks.push(cur); return cur; };
    const addRefs = (c, f) => { for (const r of f.refs || []) if (!c.refs.includes(r)) c.refs.push(r); };
    for (const f of frames) {
      const n = fin(f.bytes) ? f.bytes : 0;
      if (n <= 0) continue;
      if (n <= B) {
        if (!cur || cur.bytes + n > B) open();
        cur.parts.push({ ordinal: f.ordinal, offset: 0, bytes: n, of: n, refs: (f.refs || []).length > 0 });
        cur.bytes += n; addRefs(cur, f);
      } else {
        for (let off = 0; off < n; off += B) {
          const take = Math.min(B, n - off);
          open();
          cur.parts.push({ ordinal: f.ordinal, offset: off, bytes: take, of: n, refs: (f.refs || []).length > 0 });
          cur.bytes += take; cur.resumable = true;
          if (off === 0) addRefs(cur, f);
        }
      }
    }
    for (const c of chunks) if (c.refs.length && c.parts.every((p) => p.refs)) c.kind = 'index';
    const refs = [];
    for (const c of chunks) for (const r of c.refs) if (!refs.includes(r)) refs.push(r);
    return { datasetId: ds.datasetId, budgetBytes: B, bytes: chunks.reduce((a, c) => a + c.bytes, 0), chunks, refs };
  }

  // ------------------------------------------------------------ offers and lifecycle
  const S = () => O.sources;
  const allOffers = (t) => (S().allOffers ? S().allOffers() : S().offers(t));
  // Note: the unit is the next chunk: its remaining bytes must fit the store and the contact; a unit that does not fit makes the offer pending with its reason.
  function unitOf(o, acked) {
    const ds = S().dataset(o.datasetId);
    if (!ds) return { bytes: o.bytes, chunks: [] };
    const ch = chunk(ds).chunks;
    let end = 0;
    for (const c of ch) { end += c.bytes; if (end > acked + 1e-6) return { bytes: end - acked, chunks: ch }; }
    return { bytes: 0, chunks: ch };
  }
  function describe(o, t, ctx) {
    const c = ctx || {};
    const m = metaOf(o);
    const klass = classify(m);
    const acked = fin(c.partial && c.partial[o.offerId]) ? c.partial[o.offerId] : (o.partialBytes || 0);
    const dl = fin(m.deadline) ? m.deadline : null;
    const done = o.completeAt !== null && o.completeAt !== undefined;
    const missed = dl !== null && (done ? o.completeAt > dl : t > dl);
    const out = Object.assign({}, o, { class: klass, deadline: dl, missed, outcome: dl === null ? null : done ? (missed ? 'missed' : 'met') : (missed ? 'missed' : null), state: 'queued', reason: null, receivedBytes: done ? o.bytes : acked });
    const ds = S().dataset(o.datasetId);
    const ret = ds && ds.emission && ds.emission.retention;
    if (done) out.state = 'complete';
    else if (ret && ret.kind === 'window' && t > o.availableFrom + ret.windowS) out.state = 'withdrawn';
    else if (c.receiving === o.offerId) out.state = 'receiving';
    else if (o.availableFrom > t) { out.state = 'pending'; out.reason = REASONS.notYet; }
    else if (CLASSES.find((x) => x.id === klass).optIn && !c.bulk) { out.state = 'pending'; out.reason = REASONS.bulk; }
    else {
      const u = unitOf(o, acked).bytes;
      out.unitBytes = u;
      if (fin(c.storeFreeBytes) && u > c.storeFreeBytes) { out.state = 'pending'; out.reason = REASONS.store; }
      else if (fin(c.contactBytes) && u > c.contactBytes) { out.state = 'pending'; out.reason = REASONS.contact; }
      else if (missed) out.state = 'missed';
      else if (acked > 0) out.state = 'partial';
    }
    return out;
  }
  const STARTABLE = { queued: 1, partial: 1, receiving: 1, missed: 1 };
  function offers(ctx) {
    const c = ctx || {};
    const t = fin(c.t) ? c.t : O.clock.t;
    const all = allOffers(t).map((o) => describe(o, t, c));
    const live = order(all.filter((o) => STARTABLE[o.state]), c);
    live.forEach((o, i) => { o.position = i; });
    const rest = all.filter((o) => !STARTABLE[o.state]).sort((a, b) => (a.createdAt - b.createdAt) || (a.offerId < b.offerId ? -1 : 1));
    return live.concat(rest);
  }
  const queue = (ctx) => offers(ctx).filter((o) => STARTABLE[o.state]);
  const pending = (ctx) => offers(ctx).filter((o) => o.state === 'pending');
  function progress(offerId, ctx) {
    const c = ctx || {};
    const o = offers(c).find((x) => x.offerId === offerId);
    if (!o) return null;
    const acked = fin(c.partial && c.partial[offerId]) ? c.partial[offerId] : (o.partialBytes || 0);
    const ds = S().dataset(o.datasetId);
    let end = 0;
    const chunks = ds ? chunk(ds).chunks.map((x) => {
      const start = end; end += x.bytes;
      const got = o.state === 'complete' ? x.bytes : Math.max(0, Math.min(x.bytes, acked - start));
      return { index: x.index, kind: x.kind, bytes: x.bytes, receivedBytes: got, state: got >= x.bytes ? 'done' : got > 0 ? 'partial' : 'waiting', refs: x.refs.slice() };
    }) : [];
    return { offerId, datasetId: o.datasetId, state: o.state, reason: o.reason, class: o.class, deadline: o.deadline, missed: o.missed, outcome: o.outcome, bytes: o.bytes, receivedBytes: o.receivedBytes, fraction: o.bytes > 0 ? Math.min(1, o.receivedBytes / o.bytes) : 1, position: o.position === undefined ? null : o.position, chunks };
  }

  // ------------------------------------------------------------ configuration, persistence and audit
  function configure(patch) {
    const p = patch || {};
    if (p.budgetBytes !== undefined) { if (!(fin(p.budgetBytes) && p.budgetBytes > 0)) throw new Error('V-TRAFFIC budget must be a positive number of bytes'); cfg.budgetBytes = Math.floor(p.budgetBytes); }
    if (p.ackBlockBytes !== undefined) { if (!(fin(p.ackBlockBytes) && p.ackBlockBytes > 0)) throw new Error('V-TRAFFIC ack block must be a positive number of bytes'); cfg.ackBlockBytes = Math.floor(p.ackBlockBytes); }
    if (p.classes) setClasses(p.classes, p.promote);
    return Object.assign({}, cfg);
  }
  O.persist.register('traffic', { save: () => ({ v: 1, budgetBytes: cfg.budgetBytes, ackBlockBytes: cfg.ackBlockBytes }), load(d) { configure({ budgetBytes: d.budgetBytes, ackBlockBytes: d.ackBlockBytes }); } });
  O.audit.register('offers', {
    list: () => allOffers(O.clock.t).map((o) => ({ id: o.offerId, offerId: o.offerId, bytes: o.bytes, class: classify(metaOf(o)), availableFrom: o.availableFrom, createdAt: o.createdAt })),
    required: ['offerId', 'bytes', 'class', 'availableFrom', 'createdAt'],
    check: (o) => { const p = []; if (!(fin(o.bytes) && o.bytes >= 0)) p.push('bytes not measured'); if (!rankOf.has(o.class)) p.push('class outside the table'); return p; },
  });

  O.traffic = {
    classify, order, chunk, queue, offers, pending, progress, configure,
    top: (ctx) => queue(ctx)[0] || null,
    config: () => Object.assign({}, cfg),
    classes: () => CLASSES.map((c) => Object.assign({}, c)),
    reasons: () => Object.assign({}, REASONS),
  };

  // ============================================================ DATA SECTION (policy data; no dataset or source ids)
  // Note: TRAFFIC DATA begin policy
  const POLICY = {
    // Note: reading 7: the budget is the maximum size of one transfer chunk or offer unit.
    budgetBytes: 8e6,
    ackBlockBytes: 5e5,
    // Note: class rank is the order of the list; default takes unknown names; deadlineClass takes promotable classes with a finite deadline; optIn classes need an explicit request.
    classes: [
      { id: 'safety', rank: 0, aliases: ['urgent'] },
      { id: 'deadline-bound', rank: 1, aliases: ['deadline'], deadlineClass: true },
      { id: 'routine', rank: 2, aliases: [], default: true },
      { id: 'bulk', rank: 3, aliases: ['raw'], optIn: true },
    ],
    promote: ['routine'],
  };
  // Note: TRAFFIC DATA end policy

  H.addModule({
    name: 'ops-traffic',
    order: 99.25,
    headless: true,
    label: 'Transfer traffic policy',
    init() { O.traffic.configure(POLICY); },
  });
})();
} catch (e) { __halcyonFileError("94b-ops-traffic.js", e); } }
