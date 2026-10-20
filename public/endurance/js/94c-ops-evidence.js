'use strict';
/* ==== 94c-ops-evidence.js ==== */
window.__halcyonFile = "94c-ops-evidence.js";
{ try {
// Note: C-030 evidence sufficiency: predicates as data over readable records, immutable datasets and provenance; labels are scenario display rows, never mechanism.
// Note: read-only: nothing here dispatches, resets plant, writes a source, offer, dataset, record or flag.
(() => {
  const O = H.ops;
  if (!O) return;
  const fin = Number.isFinite;

  // ------------------------------------------------------------ claim rows (data) and the frame matcher
  // Note: claim row {id, frame:{kind?, state?, has:[substrings]}, forecast?}; a frame supports a claim when its state and every substring match; titles, record ids and flags are never read.
  const claims = new Map();
  function addClaim(row) {
    if (!row || !row.id || !row.frame || !Array.isArray(row.frame.has)) return { ok: false, why: 'claim row needs id and frame.has[]' };
    claims.set(row.id, Object.freeze(JSON.parse(JSON.stringify(row))));
    return { ok: true, id: row.id };
  }
  const specOf = (s) => (typeof s === 'string' ? claims.get(s) || null : s && s.frame ? s : null);
  function frameMatches(f, spec) {
    const want = spec.frame;
    if (!f || f.state !== (want.state || 'present')) return false;
    if (want.kind && f.kind !== want.kind) return false;
    const text = typeof f.text === 'string' ? f.text : '';
    for (const s of want.has) if (text.indexOf(s) < 0) return false;
    return true;
  }

  // ------------------------------------------------------------ witnesses: one per (producer, contentId)
  // Note: holder check by hash: a copy that carries a hash must equal the record content id; copies without one inherit the record check (O.records.verify).
  function liveHolders(rec) {
    const hs = O.records.holders(rec.id);
    const out = [];
    (rec.copies || []).forEach((c, i) => { if (hs[i] && hs[i].ok && (c.hash === undefined || c.hash === rec.contentId)) out.push(hs[i]); });
    return out;
  }
  const datasetBy = () => { const m = new Map(); for (const d of O.sources.datasets()) m.set(d.contentId, d); return m; };
  // Note: why a record cannot witness; null means it can. Order is fixed so reasons are stable.
  function refusal(rec, ds) {
    const o = rec.origin || {};
    if (o.external !== true || (o.kind !== 'received' && o.kind !== 'historical')) return 'not-external-source';
    if (!O.sources.source(o.producer)) return 'producer-unregistered';
    if (!ds || ds.producer !== o.producer) return 'no-matching-dataset';
    if (!O.records.verify(rec.id)) return 'content-edited';
    if (o.kind === 'received' && !(rec.receipts || []).some((r) => r.complete)) return 'reception-incomplete';
    if (rec.copies && rec.copies.length && !liveHolders(rec).length) return 'evidence-lost';
    return null;
  }
  const chainOf = (ds) => (ds && Array.isArray(ds.inputs) ? ds.inputs.map((i) => i.contentId || i.ref) : []);
  // Note: all witnesses for a claim spec: {key, producer, contentId, datasetId, records[], inputs[], claims}; copies and repacketized deliveries collapse by key.
  function witnesses(spec) {
    const byCid = datasetBy();
    const map = new Map();
    const rejected = [];
    for (const rec of O.records.list()) {
      const ds = byCid.get(rec.contentId) || null;
      if (!ds || !(ds.frames || []).some((f) => frameMatches(f, spec))) {
        // Note: a record with other content is not evidence for this claim, whatever it is called.
        continue;
      }
      const why = refusal(rec, ds);
      if (why) { rejected.push({ record: rec.id, why }); continue; }
      const key = ds.producer + '|' + ds.contentId;
      if (!map.has(key)) map.set(key, { key, producer: ds.producer, contentId: ds.contentId, datasetId: ds.datasetId, records: [], inputs: chainOf(ds), claims: ds.claims || {}, producedAt: ds.producedAt });
      map.get(key).records.push(rec.id);
    }
    return { list: [...map.values()], rejected };
  }

  // ------------------------------------------------------------ predicates
  // Note: has(claimSpec): at least one witness; returns the witnesses and the rejected records with a reason code.
  function has(claimSpec) {
    const spec = specOf(claimSpec);
    if (!spec) return { ok: false, witnesses: [], rejected: [], reasons: [{ code: 'claim-unknown' }] };
    const w = witnesses(spec);
    return { ok: w.list.length > 0, witnesses: w.list, rejected: w.rejected, reasons: w.list.length ? [] : [{ code: 'no-readable-evidence', claim: spec.id || null, rejected: w.rejected.map((r) => r.why) }] };
  }
  // Note: independent(a, b): different producer, different content, and no shared input in their chains; a copy of one content id is the same witness.
  function independent(a, b) {
    if (!a || !b) return false;
    if (a.producer === b.producer || a.contentId === b.contentId) return false;
    const ca = new Set(a.inputs || []);
    return !(b.inputs || []).some((x) => ca.has(x));
  }
  // Note: witness view of a local analysis input record (producer null = ship); never external.
  function localWitness(id) {
    const r = O.records.get(id);
    if (!r) return null;
    const o = r.origin || {};
    return { producer: o.producer === undefined || o.producer === null ? 'local:' + id : o.producer, contentId: r.contentId, inputs: (o.inputs || []).map((i) => i.contentId || i.ref || i.lineage || i.kind) };
  }
  // Note: correlates / prospective share one code path with analysis: the exchange is passed as the forecast of the same evaluator.
  function compare(profileId, recordIds, exchangeId) {
    const d = O.analysis.evaluate(profileId, recordIds, [exchangeId]);
    const f = (d.forecasts || []).find((x) => x.id === exchangeId) || null;
    return { derived: d, forecast: f, correlates: !!f && (f.state === 'matched' || f.state === 'late'), prospective: !!f && f.state === 'matched' };
  }
  const correlates = (exchangeId, profileId, recordIds) => compare(profileId, recordIds, exchangeId).correlates;
  const prospective = (exchangeId, profileId, recordIds) => compare(profileId, recordIds, exchangeId).prospective;

  // ------------------------------------------------------------ labels (scenario data) interpreted by generic requirement kinds
  const labels = [];
  function addLabel(row) {
    if (!row || !row.label || !Array.isArray(row.requires)) return { ok: false, why: 'label row needs label and requires[]' };
    const i = labels.findIndex((l) => l.label === row.label);
    const frozen = Object.freeze(JSON.parse(JSON.stringify(row)));
    if (i >= 0) labels[i] = frozen; else labels.push(frozen);
    return { ok: true, label: row.label };
  }
  const supportedCache = { stamp: null, map: null };
  // Note: kinds: alive (run not ended), has (claim row), label (another label supported), exchange (independent received exchange correlating a qualifying analysis result; prospective when a forecast).
  function requirement(req, ctx) {
    if (req.kind === 'alive') return O.run.status === 'ended' ? { ok: false, reasons: [{ code: 'run-ended', cause: O.run.cause || null }] } : { ok: true, reasons: [] };
    if (req.kind === 'has') { const h = has(req.claim); return { ok: h.ok, reasons: h.reasons }; }
    if (req.kind === 'label') { const r = ctx.eval(req.label); return { ok: r.supported, reasons: r.supported ? [] : [{ code: 'label-unsupported', label: req.label }] }; }
    if (req.kind === 'exchange') return exchange(req, ctx);
    return { ok: false, reasons: [{ code: 'requirement-unknown', kind: req.kind }] };
  }
  function exchange(req, ctx) {
    const spec = specOf(req.claim);
    if (!spec) return { ok: false, reasons: [{ code: 'claim-unknown' }] };
    const w = witnesses(spec);
    if (!w.list.length) return { ok: false, reasons: [{ code: 'no-independent-producer', rejected: w.rejected.map((r) => r.why) }] };
    const results = O.analysis.results().filter((r) => r.verdict === 'supported');
    if (!results.length) return { ok: false, reasons: [{ code: 'no-qualifying-analysis' }] };
    const why = [];
    for (const res of results) {
      const recIds = res.inputs.filter((i) => i.kind === 'record').map((i) => i.ref.replace(/^record:/, ''));
      const base = O.analysis.evaluate(res.profileId, recIds);
      if (base.verdict !== 'supported') { why.push({ code: 'analysis-no-longer-supported', result: res.id }); continue; }
      const locals = recIds.map(localWitness).filter(Boolean);
      for (const wit of w.list) {
        if (locals.some((l) => !independent(wit, l))) { why.push({ code: 'exchange-not-independent', exchange: wit.contentId }); continue; }
        const c = compare(res.profileId, recIds, wit.records[0]);
        if (!c.correlates) { why.push({ code: 'exchange-does-not-correlate', exchange: wit.contentId, states: c.forecast && c.forecast.state }); continue; }
        if (spec.forecast && !c.prospective) { why.push({ code: 'exchange-not-prospective', exchange: wit.contentId, leadS: c.forecast.leadS, marginS: c.forecast.marginS }); continue; }
        return { ok: true, reasons: [], witness: wit.contentId, result: res.id, leadS: c.forecast.leadS };
      }
    }
    return { ok: false, reasons: why };
  }
  // Note: evaluate(label) is pure and read-only; recursion is bounded by the label list length.
  function evaluate(label, ctxIn) {
    const row = labels.find((l) => l.label === label);
    if (!row) return { label, supported: false, reasons: [{ code: 'label-unknown' }] };
    const ctx = ctxIn || { depth: 0, eval: (l) => evaluate(l, ctx) };
    if (ctx.depth > labels.length) return { label, supported: false, reasons: [{ code: 'label-cycle' }] };
    ctx.depth++;
    const reasons = [];
    let ok = true;
    for (const req of row.requires) { const r = requirement(req, ctx); if (!r.ok) { ok = false; reasons.push(...r.reasons); } }
    ctx.depth--;
    return { label, supported: ok, reasons };
  }
  // Note: current = the last supported label in table order, or the run end row when the run has ended.
  function conclusions() {
    const out = labels.map((l) => evaluate(l.label));
    let current = null;
    if (O.run.status === 'ended') {
      const row = RUN_END.find((r) => r.outcome === O.run.outcome) || RUN_END.find((r) => r.outcome === null);
      current = { label: row.label, final: true, cause: O.run.cause || null, t: O.run.endedAt === undefined ? null : O.run.endedAt };
    } else {
      const sup = out.filter((x) => x.supported);
      current = sup.length ? { label: sup[sup.length - 1].label, final: false } : null;
    }
    return { labels: out, current };
  }
  // Note: display rows for the end screen: what is shown for the current conclusion and for the supported ones; the label name is bookkeeping.
  function view() {
    const c = conclusions();
    const row = (label) => DISPLAY.find((d) => d.label === label) || null;
    const cur = c.current ? Object.assign({}, c.current, row(c.current.label) ? { title: row(c.current.label).title, lines: row(c.current.label).lines.slice() } : {}) : null;
    return { current: cur, supported: c.labels.filter((x) => x.supported).map((x) => x.label), unavailable: c.labels.filter((x) => !x.supported).map((x) => ({ label: x.label, reasons: x.reasons })) };
  }
  // Note: outcomeModel is the whole display as data: read-only, from conclusions() only; labels are bookkeeping, titles and lines are display rows.
  function outcomeModel() {
    const c = conclusions();
    const disp = (label) => DISPLAY.find((d) => d.label === label) || { title: label, lines: [] };
    const reasonText = (r) => (REASON_TEXT[r.code] || 'Not supported (' + r.code + ').') + (r.rejected && r.rejected.length ? ' ' + r.rejected.join('; ') + '.' : '');
    const supported = c.labels.filter((x) => x.supported).map((x) => ({ title: disp(x.label).title, lines: disp(x.label).lines.slice() }));
    const unavailable = c.labels.filter((x) => !x.supported).map((x) => ({ title: disp(x.label).title, reasons: x.reasons.map(reasonText).filter((t, i, a) => a.indexOf(t) === i) }));
    const end = c.current && c.current.final ? RUN_END.find((r) => r.label === c.current.label) : null;
    const rw = returnWalk();
    return {
      state: c.current && c.current.final ? 'ended' : 'live',
      current: c.current && !c.current.final ? { title: disp(c.current.label).title, lines: disp(c.current.label).lines.slice() } : null,
      runEnd: end ? { title: end.title, text: end.text, cause: c.current.cause, t: c.current.t } : null,
      supported, unavailable,
      returnWalk: { available: rw.available, text: rw.available ? RETURN_WALK.instruction : RETURN_WALK.endedText, routes: rw.routes },
    };
  }
  // Note: outcomeLines flattens a model to display lines; pure, so both the end screen and the tablet panel show identical text.
  function outcomeLines(m) {
    const out = [];
    if (m.runEnd) out.push({ kind: 'head', text: m.runEnd.title }, { kind: 'line', text: m.runEnd.text });
    if (m.current) out.push({ kind: 'head', text: m.current.title }, ...m.current.lines.map((t) => ({ kind: 'line', text: t })));
    for (const x of m.supported) out.push({ kind: 'head', text: 'Supported: ' + x.title }, ...x.lines.map((t) => ({ kind: 'line', text: t })));
    for (const x of m.unavailable) out.push({ kind: 'head', text: 'Unavailable: ' + x.title }, ...x.reasons.map((t) => ({ kind: 'reason', text: t })));
    out.push({ kind: 'head', text: 'The way back' }, { kind: 'line', text: m.returnWalk.text });
    return out;
  }
  function returnWalk() {
    return { routes: RETURN_WALK.routes.slice(), preserved: RETURN_WALK.preserved.slice(), available: O.run.status !== 'ended' };
  }

  O.evidence = {
    has, independent, correlates, prospective, compare, witnesses: (c) => { const s = specOf(c); return s ? witnesses(s).list : []; },
    addClaim, claims: () => [...claims.values()], addLabel, labels: () => labels.slice(),
    evaluate: (label) => evaluate(label), conclusions, view, returnWalk, outcomeModel, outcomeLines,
    display: () => DISPLAY.map((d) => JSON.parse(JSON.stringify(d))),
    runEnd: () => RUN_END.map((d) => JSON.parse(JSON.stringify(d))),
  };
  O.audit.register('evidence', { list: () => labels.slice(), required: ['label', 'requires'] });
  O.audit.register('claims', { list: () => [...claims.values()], required: ['id', 'frame.has'] });

  // Note: SCENARIO DATA begin claims
  const CLAIM_ROWS = [
    { id: 'departureAccount', subject: 'crew', event: 'departure', claimKind: 'account', frame: { kind: 'text', state: 'present', has: ['DEPARTURE ACCOUNT'] } },
    { id: 'pulseExchange', subject: 'shelf pulse', event: 'prediction', claimKind: 'forecast', forecast: true, frame: { kind: 'text', state: 'present', has: ['FORECAST '] } },
  ];
  // Note: SCENARIO DATA end claims

  // Note: SCENARIO DATA begin labels
  const LABEL_ROWS = [
    { label: 'Keeping Watch', requires: [{ kind: 'alive' }] },
    { label: 'Departure Understood', requires: [{ kind: 'alive' }, { kind: 'has', claim: 'departureAccount' }] },
    { label: 'A Return Address', requires: [{ kind: 'label', label: 'Departure Understood' }, { kind: 'exchange', claim: 'pulseExchange' }] },
  ];
  // Note: SCENARIO DATA end labels

  // Note: SCENARIO DATA begin outcome-display
  const DISPLAY = [
    { label: 'Keeping Watch', title: 'The watch continues', lines: ['The station is running. No readable account explains why the crew left.'] },
    { label: 'Departure Understood', title: 'The departure is understood', lines: ['A readable account from the far side states that the crew chose to go together on D210.', 'It does not say that they arrived, or that they are alive.'] },
    { label: 'A Return Address', title: 'Someone answered', lines: ['An independent source predicted what the station then observed.', 'The same account holds: the crew left on purpose, and the way back is watched from both ends.'] },
  ];
  const RUN_END = [
    { outcome: 'ship-loss', label: 'ship loss', title: 'The ship was lost', text: 'The ship could not be kept viable.' },
    { outcome: null, label: 'death', title: 'You did not survive', text: 'You did not survive.' },
  ];
  const REASON_TEXT = {
    'run-ended': 'The run has ended.',
    'no-independent-producer': 'No independent source exists that could answer; nothing outside the station produces a comparable account.',
    'no-readable-evidence': 'No readable account supports it yet.',
    'no-qualifying-analysis': 'No analysis result supports it yet.',
    'analysis-no-longer-supported': 'The analysis that supported it no longer holds.',
    'exchange-not-independent': 'The answer shares its origin with the station and does not count.',
    'exchange-does-not-correlate': 'The answer does not match what the station observed.',
    'exchange-not-prospective': 'The answer came after the event and does not count as a prediction.',
    'label-unsupported': 'A weaker conclusion it depends on is not supported.',
    'claim-unknown': 'The claim it needs is not defined.',
    'label-cycle': 'The conclusion depends on itself.',
    'requirement-unknown': 'A requirement is not understood.',
  };
  // Note: SCENARIO DATA end outcome-display

  // Note: SCENARIO DATA begin return-walk
  const RETURN_WALK = { routes: ['ops-garden', 'garden-ops'], preserved: ['lights', 'water', 'damage', 'robots', 'records.copies', 'stock', 'jobs', 'programs'],
    instruction: 'The way back is on foot between the ops deck and the garden; the station keeps lights, water, damage, robots, record copies, stock, jobs and programs as they are.', endedText: 'The run has ended; no walk back is possible.' };
  // Note: SCENARIO DATA end return-walk

  H.addModule({
    name: 'ops-evidence',
    order: 99.4,
    headless: true,
    label: 'Evidence and conclusions',
    init() {
      for (const r of CLAIM_ROWS) { const x = addClaim(r); if (!x.ok) H.error('claim ' + r.id + ': ' + x.why); }
      for (const r of LABEL_ROWS) { const x = addLabel(r); if (!x.ok) H.error('label ' + r.label + ': ' + x.why); }
    },
  });
})();
} catch (e) { __halcyonFileError("94c-ops-evidence.js", e); } }
