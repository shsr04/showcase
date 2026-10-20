'use strict';
/* ==== 94b-ops-analysis.js ==== */
window.__halcyonFile = "94b-ops-analysis.js";
{ try {
// Note: C-029 analysis: generic profiles (data), one read-only evaluator over typed measurements, forecast comparison; its output is local derived data and never source data.
// Note: this file holds mechanism only; the scenario profile row sits in the marked SCENARIO DATA region at the end and registers through O.analysis.addProfile.
(() => {
  const O = H.ops;
  if (!O) return;

  const profiles = new Map();
  const seeded = new Set();
  const results = [];
  const RESULT_CAP = 200;
  let seed = 0;

  const cid = (x) => O.ident.contentId(x);
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const fin = Number.isFinite;
  const round = (x, n) => (fin(x) ? Math.round(x * 10 ** n) / 10 ** n : null);
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) deepFreeze(o[k]); }
    return o;
  }
  const bad = (why) => ({ ok: false, why: 'V-PRF ' + why });

  // ------------------------------------------------------------ profiles (data rows)
  // Note: a row declares calibration need, sample count, quality limits, consistency, source period and window, timing margin and the uncertainty model of its measurement class.
  function addProfile(row) {
    if (!row || typeof row.id !== 'string' || !row.id) return bad('profile needs an id');
    if (typeof row.class !== 'string' || !row.class) return bad('profile needs a class');
    const cal = row.calibration;
    if (!cal || typeof cal.before !== 'boolean' || typeof cal.after !== 'boolean') return bad('calibration needs before and after flags');
    if (!(Number.isInteger(row.minSamples) && row.minSamples >= 1)) return bad('minSamples must be an integer >= 1');
    if (!fin(row.qualityMin)) return bad('qualityMin must be a number');
    if (!(fin(row.consistencySigma) && row.consistencySigma > 0)) return bad('consistencySigma must be > 0');
    if (!(row.sourcePeriodS === null || (fin(row.sourcePeriodS) && row.sourcePeriodS > 0))) return bad('sourcePeriodS must be null or > 0');
    if (!(row.sourceWindowS === null || (fin(row.sourceWindowS) && row.sourceWindowS >= 0))) return bad('sourceWindowS must be null or >= 0');
    if (!(fin(row.timingMarginS) && row.timingMarginS >= 0)) return bad('timingMarginS must be >= 0');
    const um = row.uncertaintyModel;
    if (um !== 'none' && !(um && um.kind === 'exposure' && ['baseSigma', 'refDurationS', 'minDurationS', 'pointingRefDeg', 'qualityFloor'].every((k) => fin(um[k]) && um[k] > 0))) return bad('uncertaintyModel must be none or an exposure law');
    const p = Object.assign({ title: row.id, sigmaMax: null, pointingMaxDeg: null, eclipse: 'allow', combine: 'inverse-variance' }, clone(row));
    profiles.set(p.id, deepFreeze(p));
    return { ok: true, id: p.id };
  }
  const profileOf = (id) => profiles.get(id) || null;

  // ------------------------------------------------------------ measurement model (acquisition side)
  // Note: the sigma law of one exposure: duration, pointing error, plate quality and instrument factor (generic copy of the legacy campaign law).
  function sigmaOf(p, e) {
    const um = p.uncertaintyModel;
    if (um === 'none') return null;
    const q = fin(e.quality) ? e.quality : 0;
    const dur = fin(e.durationS) ? e.durationS : 0;
    const pe = fin(e.pointingDeg) ? e.pointingDeg : 1;
    const f = um.instrumentFactor && fin(um.instrumentFactor[e.instrument]) ? um.instrumentFactor[e.instrument] : 1;
    return (um.baseSigma * Math.sqrt(um.refDurationS / Math.max(um.minDurationS, dur)) * (1 + pe / um.pointingRefDeg) * f) / Math.max(um.qualityFloor, q);
  }
  // Note: deterministic scatter from a private stream (never advances the world rng): same exposure start gives the same draw.
  function scatter(key) {
    let s = ((seed >>> 0) ^ Math.imul(Math.floor(key * 4) >>> 0, 2654435761)) >>> 0;
    const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const z = (u() + u() + u() - 1.5) * 2;
    return Math.max(-1.5, Math.min(1.5, z));
  }
  // Note: limits an exposure runs against: one row per violated profile limit with the measured and the limiting value.
  function limitsOf(p, m) {
    const out = [];
    if (m.partial) out.push({ kind: 'partial', measured: m.durationS, limit: m.requestedS });
    if (fin(m.quality) ? m.quality < p.qualityMin : true) out.push({ kind: 'quality', measured: fin(m.quality) ? m.quality : null, limit: p.qualityMin });
    if (fin(p.pointingMaxDeg) && !(m.pointingDeg <= p.pointingMaxDeg)) out.push({ kind: 'pointing', measured: m.pointingDeg, limit: p.pointingMaxDeg });
    if (p.eclipse === 'refuse' && m.inEclipse) out.push({ kind: 'eclipse', measured: true, limit: false });
    if (m.calibrationRole === 'target' && fin(p.sigmaMax) && fin(m.sigma) && !(m.sigma < p.sigmaMax)) out.push({ kind: 'sigma', measured: m.sigma, limit: p.sigmaMax });
    return out;
  }
  function measure(profileId, e, truth) {
    const p = profileOf(profileId);
    if (!p || !e) return null;
    const sigma = sigmaOf(p, e);
    const probe = { partial: !!e.partial, durationS: e.durationS, requestedS: null, quality: e.quality, pointingDeg: e.pointingDeg, inEclipse: false, calibrationRole: 'target', sigma };
    const lim = limitsOf(p, probe);
    const detected = lim.length === 0 && fin(truth);
    return { value: detected ? round(truth + scatter(e.start) * (sigma || 0), 2) : null, sigma: sigma === null ? 0 : round(sigma, 3), detected };
  }

  // ------------------------------------------------------------ text generated from profile data
  // Note: a zero sigma (exact measurement) is floored for weights and tolerances.
  const sg = (m) => Math.max(m.sigma, 1e-6);
  const words = (s) => String(s).replace(/_/g, ' ');
  const num = (x) => (fin(x) ? String(round(x, 3)) : 'unknown');
  function limitText(l) {
    switch (l.kind) {
      case 'quality': return 'quality ' + num(l.measured) + ' below the minimum ' + num(l.limit);
      case 'pointing': return 'pointing error ' + num(l.measured) + ' deg above the limit ' + num(l.limit) + ' deg';
      case 'partial': return 'partial integration ' + num(l.measured) + ' s of ' + num(l.limit) + ' s';
      case 'eclipse': return 'exposure taken in eclipse';
      case 'sigma': return 'uncertainty ' + num(l.measured) + ' at or above the limit ' + num(l.limit);
      case 'source-window': return 'started ' + num(l.measured) + ' s after the source epoch, window ' + num(l.limit) + ' s';
      case 'value': return 'no value measured';
      case 'samples': return num(l.measured) + ' valid exposures of the required ' + num(l.limit);
      case 'calibration-before': return 'no good calibration exposure before the first target exposure';
      case 'calibration-after': return 'no good calibration exposure after the last target exposure';
      default: return l.kind;
    }
  }
  // Note: record lines of one measurement; every number shown comes from the measurement or the profile.
  function describe(profileId, m) {
    const p = profileOf(profileId);
    if (!p || !m) return null;
    const lim = limitsOf(p, m);
    if (m.calibrationRole === 'calibrator') {
      return ['CALIBRATION  ' + words(m.quantity) + ' ' + (lim.length ? 'not reached · ' + lim.map(limitText).join('; ') : 'reached') + ' · quality ' + num(m.quality) + ' (minimum ' + num(p.qualityMin) + ')'];
    }
    if (!lim.length && fin(m.value)) {
      return ['CANDIDATE    ' + words(m.quantity) + ' ' + m.value.toFixed(2) + (fin(m.sigma) ? ' ± ' + m.sigma.toFixed(2) : '') + ' ' + m.unit + ' (1 sigma)', '             quality ' + num(m.quality) + ' (minimum ' + num(p.qualityMin) + ')'];
    }
    return ['INCONCLUSIVE  ' + (lim.length ? lim.map(limitText).join('; ') : 'no value measured'), '             no ' + words(m.quantity) + ' given'];
  }
  function thresholds(profileId) {
    const p = profileOf(profileId);
    if (!p) return null;
    const rows = [];
    if (p.calibration.before || p.calibration.after) rows.push({ label: 'calibration', text: 'good calibration exposure ' + [p.calibration.before ? 'before' : null, p.calibration.after ? 'after' : null].filter(Boolean).join(' and ') + ' the target exposures' + (fin(p.calibration.maxAgeS) ? ' within ' + p.calibration.maxAgeS + ' s' : '') });
    rows.push({ label: 'samples', text: 'at least ' + p.minSamples + ' complete target exposures' });
    rows.push({ label: 'quality', text: 'exposure quality of at least ' + p.qualityMin });
    if (fin(p.sigmaMax)) rows.push({ label: 'sigma', text: 'uncertainty below ' + p.sigmaMax });
    if (fin(p.pointingMaxDeg)) rows.push({ label: 'pointing', text: 'pointing error at most ' + p.pointingMaxDeg + ' deg' });
    rows.push({ label: 'consistency', text: 'values consistent within ' + p.consistencySigma + ' sigma' });
    if (fin(p.sourcePeriodS)) rows.push({ label: 'source', text: 'source period ' + p.sourcePeriodS + ' s, window ' + p.sourceWindowS + ' s after each epoch' });
    rows.push({ label: 'timing', text: 'a forecast counts as prospective only when received more than ' + p.timingMarginS + ' s before the exposure' });
    return rows;
  }
  // Note: source epochs are multiples of the period on the ship day clock.
  function pulse(profileId, t) {
    const p = profileOf(profileId);
    if (!p || !fin(p.sourcePeriodS)) return null;
    const off = O.clock.epochHour * 3600;
    const prev = Math.floor((off + t) / p.sourcePeriodS + 1e-9) * p.sourcePeriodS - off;
    return { prev, next: prev + p.sourcePeriodS, afterS: t - prev };
  }

  // ------------------------------------------------------------ forecasts (independent received datasets)
  const FORECAST_TAG = 'FORECAST ';
  // Note: a forecast frame carries its predictions as one typed JSON text; helper for producers.
  function forecastFrame(spec, ordinal) {
    return { ordinal: ordinal || 1, kind: 'text', text: FORECAST_TAG + O.ident.canon({ predictions: spec.predictions || [], references: spec.references || {} }) };
  }
  function parseForecast(recOrId) {
    const rec = typeof recOrId === 'string' ? O.records.get(recOrId) : recOrId;
    if (!rec) return { ok: false, why: 'forecast-missing' };
    const fr = rec.data && Array.isArray(rec.data.frames) ? rec.data.frames : [];
    const line = rec.data && typeof rec.data.text === 'string' ? rec.data.text.split('\n').find((x) => x.startsWith(FORECAST_TAG)) : null;
    if (!line || !fr.some((x) => x.state === 'present')) return { ok: false, why: 'forecast-unreadable' };
    try {
      const j = JSON.parse(line.slice(FORECAST_TAG.length));
      if (!Array.isArray(j.predictions)) return { ok: false, why: 'forecast-unreadable' };
      return { ok: true, predictions: j.predictions, references: j.references || {} };
    } catch (e) { return { ok: false, why: 'forecast-unreadable' }; }
  }
  const overlaps = (a, b, slack) => a && b && fin(a.start) && fin(a.end) && fin(b.start) && fin(b.end) && a.start <= b.end + slack && a.end >= b.start - slack;

  // Note: plan identity: the frozen plan's observe operations against the operations that produced the records (lineage stamped at issue).
  function planCheck(planId, recs) {
    const plan = O.plans && O.plans.get ? O.plans.get(planId) : null;
    if (!plan) return { required: true, planId, match: false, differences: [{ path: 'plan', planned: planId, actual: null }] };
    const ops = [];
    for (const r of recs) for (const i of (r.origin && r.origin.inputs) || []) if (i && i.kind === 'op') ops.push({ at: r.data.measurements[0].window.start, op: { device: i.device, member: i.member, args: i.args || {}, origin: { lineage: i.lineage || undefined } } });
    ops.sort((a, b) => a.at - b.at);
    const view = Object.assign({}, plan, { ops: plan.ops.filter((o) => o.member === 'observe'), entries: [] });
    const m = O.plans.match(view, ops.map((x) => x.op));
    return { required: true, planId, match: m.match, differences: m.differences.slice(0, 6) };
  }

  // Note: forecast against measurements: subject, quantity, window, value within combined sigma; receipt before acquisition by more than the profile margin; plan identity only when referenced.
  function compareForecast(p, id, groups, usedRecs) {
    const out = { id, contentId: null, state: 'absent', reasons: [], receivedAt: null, leadS: null, marginS: p.timingMarginS, plan: { required: false } };
    const rec = O.records.get(id);
    if (!rec) { out.reasons.push({ code: 'forecast-missing' }); return out; }
    out.contentId = rec.contentId;
    const rcs = (rec.receipts || []).filter((r) => r.complete);
    if (!(rec.origin && rec.origin.kind === 'received' && rec.origin.external === true)) { out.reasons.push({ code: 'forecast-not-independent', detail: 'only an externally produced, received dataset can be a forecast' }); return out; }
    if (!rcs.length) { out.reasons.push({ code: 'forecast-incomplete' }); return out; }
    if (!O.records.available(id)) { out.reasons.push({ code: 'forecast-lost' }); return out; }
    if (!O.records.verify(id)) { out.reasons.push({ code: 'forecast-unverified' }); return out; }
    const f = parseForecast(rec);
    if (!f.ok) { out.reasons.push({ code: f.why }); return out; }
    out.receivedAt = Math.min(...rcs.map((r) => r.t));
    out.receiptUncertaintyS = rcs[0].uncertaintyS === undefined ? null : rcs[0].uncertaintyS;
    const slackF = fin(rec.producedUncertaintyS) ? rec.producedUncertaintyS : 0;
    const matched = [];
    let mismatch = false;
    for (const pr of f.predictions) {
      const cands = [];
      for (const g of groups) for (const m of g.targets) if (m.target === pr.subject && m.quantity === pr.quantity && overlaps(m.window, pr.window, slackF + (fin(m.slackS) ? m.slackS : 0))) cands.push(m);
      if (!cands.length) { out.reasons.push({ code: 'forecast-no-measurement', detail: pr.subject + ' ' + pr.quantity }); continue; }
      const valid = cands.filter((m) => m.valid);
      if (!valid.length) { out.reasons.push({ code: 'forecast-no-valid-measurement', detail: pr.subject }); continue; }
      if (!fin(pr.sigma) || !(pr.sigma >= 0)) { out.reasons.push({ code: 'forecast-sigma-unknown', detail: pr.subject }); continue; }
      for (const m of valid) {
        const tol = p.consistencySigma * Math.sqrt(sg(m) * sg(m) + pr.sigma * pr.sigma);
        const delta = fin(pr.value) ? Math.abs(m.value - pr.value) : 0;
        const ok = delta <= tol;
        if (!ok) { mismatch = true; out.reasons.push({ code: 'forecast-value-mismatch', detail: pr.subject + ' measured ' + num(m.value) + ' predicted ' + num(pr.value), measured: m.value, predicted: pr.value, limit: round(tol, 3) }); }
        matched.push({ subject: pr.subject, record: m.record, start: m.window.start, delta: round(delta, 3), limit: round(tol, 3), ok });
      }
    }
    out.matched = matched;
    const refId = f.references && f.references.planId;
    if (refId) {
      out.plan = planCheck(refId, usedRecs);
      if (!out.plan.match) { out.reasons.push({ code: 'forecast-plan-mismatch', detail: 'forecast references plan ' + refId, differences: out.plan.differences }); mismatch = true; }
    }
    if (mismatch) { out.state = 'mismatched'; return out; }
    if (!matched.length) { out.state = 'absent'; return out; }
    const first = Math.min(...matched.map((m) => m.start));
    out.leadS = round(first - out.receivedAt, 3);
    if (!(first - out.receivedAt > p.timingMarginS)) { out.state = 'late'; out.reasons.push({ code: 'forecast-late', detail: 'received ' + num(out.leadS) + ' s before the exposure, margin ' + num(p.timingMarginS) + ' s', measured: out.leadS, limit: p.timingMarginS }); return out; }
    out.state = 'matched';
    return out;
  }

  // ------------------------------------------------------------ the evaluator (read only)
  // Note: reads records, plans and the flight target models; writes nothing anywhere; the derived record it returns is local analysis data.
  function evaluate(profileId, recordIds, forecastIds) {
    const p = profileOf(profileId);
    const ids = Array.isArray(recordIds) ? recordIds.slice() : [];
    const fids = Array.isArray(forecastIds) ? forecastIds.slice() : [];
    const reasons = [];
    const limits = [];
    const inputs = [];
    const finish = (verdict, extra) => {
      const body = Object.assign({ type: 'ANALYSIS', kind: 'derived', profileId, profileContentId: p ? cid(p) : null, verdict, reasons, limits, inputs }, extra || {});
      const contentId = cid(body);
      return deepFreeze(Object.assign({ id: 'an-' + contentId.slice(2, 14), contentId, producedAt: O.clock.t, origin: { kind: 'derived', producer: 'analysis:' + profileId, external: false, inputs: clone(inputs) } }, clone(body)));
    };
    if (!p) { reasons.push({ code: 'profile-unknown', detail: String(profileId) }); return finish('unavailable'); }
    // Note: 1 read the records: missing, lost, edited or measurement-free records contribute nothing.
    const usedRecs = [];
    const ms = [];
    for (const id of ids) {
      const r = O.records.get(id);
      if (!r) { reasons.push({ code: 'record-missing', record: id }); continue; }
      inputs.push({ ref: 'record:' + id, kind: 'record', contentId: r.contentId });
      if (!O.records.available(id)) { reasons.push({ code: 'record-lost', record: id }); continue; }
      if (!O.records.verify(id)) { reasons.push({ code: 'record-unverified', record: id }); continue; }
      const list = r.data && Array.isArray(r.data.measurements) ? r.data.measurements : [];
      const use = list.filter((m) => (m.calibrationRole === 'target' && m.class === p.class) || m.calibrationRole === 'calibrator');
      if (!use.length) { reasons.push({ code: 'record-no-measurement', record: id }); continue; }
      usedRecs.push(r);
      for (const m of use) ms.push(Object.assign({}, m, { record: id, slackS: fin(r.producedUncertaintyS) ? r.producedUncertaintyS : 0 }));
    }
    for (const fid of fids) { const fr = O.records.get(fid); inputs.push({ ref: 'forecast:' + fid, kind: 'forecast', contentId: fr ? fr.contentId : null }); }
    const targets = ms.filter((m) => m.calibrationRole === 'target');
    if (!targets.length) { reasons.push({ code: 'no-measurements', detail: 'no readable measurement of class ' + p.class }); return finish('unavailable', { samples: { valid: 0, required: p.minSamples, total: 0 } }); }
    // Note: 2 per target: valid exposures, consistency, calibration, source window.
    for (const m of targets) { m.limits = limitsOf(p, m); m.valid = m.limits.length === 0 && fin(m.value) && fin(m.sigma) && m.sigma >= 0; if (!m.valid && m.limits.length === 0) m.limits.push({ kind: 'value', measured: null, limit: null }); }
    const cals = ms.filter((m) => m.calibrationRole === 'calibrator' && limitsOf(p, m).length === 0).sort((a, b) => a.window.start - b.window.start);
    const names = [...new Set(targets.map((m) => m.target))];
    let anyMismatch = false, allSupported = true, validTotal = 0;
    const groups = [];
    for (const name of names) {
      const mine = targets.filter((m) => m.target === name).sort((a, b) => a.window.start - b.window.start);
      const valid = mine.filter((m) => m.valid);
      validTotal += valid.length;
      const g = { target: name, targets: mine, valid: valid.length, supported: true, checks: {} };
      for (const m of mine) if (!m.valid) for (const l of m.limits) limits.push(Object.assign({ record: m.record, target: name }, l));
      const model = O.flight && O.flight.model ? O.flight.model(name) : null;
      g.checks.samples = valid.length >= p.minSamples;
      if (!g.checks.samples) { limits.push({ kind: 'samples', measured: valid.length, limit: p.minSamples, target: name }); reasons.push({ code: 'too-few-samples', target: name, measured: valid.length, limit: p.minSamples }); }
      // consistency against the reference value of the target model and pairwise among the exposures
      let incons = false;
      const k = p.consistencySigma;
      for (const m of valid) if (model && fin(model.truth) && Math.abs(m.value - model.truth) > k * sg(m)) { incons = true; reasons.push({ code: 'value-inconsistent', target: name, record: m.record, measured: m.value, limit: round(k * sg(m), 3), reference: model.truth }); }
      for (let i = 0; i < valid.length; i++) for (let j = i + 1; j < valid.length; j++) if (Math.abs(valid[i].value - valid[j].value) > k * Math.sqrt(sg(valid[i]) ** 2 + sg(valid[j]) ** 2)) { incons = true; reasons.push({ code: 'values-disagree', target: name, record: valid[i].record + ' / ' + valid[j].record }); }
      g.checks.consistent = !incons;
      if (incons) anyMismatch = true;
      // calibration bracketing on the same instrument
      if (valid.length && (p.calibration.before || p.calibration.after)) {
        const first = valid[0], last = valid[valid.length - 1];
        const near = (c, tt) => !fin(p.calibration.maxAgeS) || Math.abs(tt - c) <= p.calibration.maxAgeS;
        const same = cals.filter((c) => c.instrument === first.instrument);
        const before = p.calibration.before ? same.filter((c) => c.window.end <= first.window.start + 1 && near(c.window.end, first.window.start)).pop() : null;
        const after = p.calibration.after ? same.find((c) => c.window.start >= last.window.end - 1 && near(c.window.start, last.window.end)) : null;
        g.checks.calibrated = (!p.calibration.before || !!before) && (!p.calibration.after || !!after);
        if (p.calibration.before && !before) { limits.push({ kind: 'calibration-before', target: name }); reasons.push({ code: 'calibration-missing', target: name, detail: 'before' }); }
        if (p.calibration.after && !after) { limits.push({ kind: 'calibration-after', target: name }); reasons.push({ code: 'calibration-missing', target: name, detail: 'after' }); }
      } else g.checks.calibrated = !(p.calibration.before || p.calibration.after) ? true : false;
      // source window: some valid exposure starts inside the window after an epoch
      if (fin(p.sourcePeriodS) && fin(p.sourceWindowS)) {
        const hit = valid.some((m) => { const u = pulse(profileId, m.window.start); return u.afterS >= 0 && u.afterS <= p.sourceWindowS; });
        g.checks.source = hit;
        if (!hit) { const u = valid.length ? pulse(profileId, valid[0].window.start) : null; limits.push({ kind: 'source-window', measured: u ? round(u.afterS, 3) : null, limit: p.sourceWindowS, target: name }); reasons.push({ code: 'outside-source-window', target: name }); }
      } else g.checks.source = true;
      g.supported = Object.values(g.checks).every(Boolean);
      if (!g.supported) allSupported = false;
      // result: inverse-variance mean
      if (valid.length) { const w = valid.map((m) => 1 / (sg(m) * sg(m))); const sw = w.reduce((a, b) => a + b, 0); g.result = { quantity: valid[0].quantity, unit: valid[0].unit, value: round(valid.reduce((a, m, i) => a + m.value * w[i], 0) / sw, 3), sigma: round(Math.sqrt(1 / sw), 3), n: valid.length }; }
      groups.push(g);
    }
    // Note: 3 forecasts: compared with the same measurements; a contradicted forecast makes the evidence mismatched, a late or absent one only withholds the prospective claim.
    const forecasts = fids.map((fid) => compareForecast(p, fid, groups, usedRecs));
    if (forecasts.some((f) => f.state === 'mismatched')) anyMismatch = true;
    for (const f of forecasts) for (const r of f.reasons) reasons.push(Object.assign({ forecast: f.id }, r));
    const verdict = anyMismatch ? 'mismatched' : allSupported ? 'supported' : 'inconclusive';
    const summary = groups.map((g) => ({ target: g.target, valid: g.valid, total: g.targets.length, supported: g.supported, checks: g.checks, result: g.result || null }));
    return finish(verdict, {
      class: p.class, samples: { valid: validTotal, required: p.minSamples, total: targets.length }, groups: summary, forecasts: forecasts.map((f) => ({ id: f.id, contentId: f.contentId, state: f.state, receivedAt: f.receivedAt, leadS: f.leadS, marginS: f.marginS, plan: f.plan, matched: f.matched || [] })),
      prospective: forecasts.some((f) => f.state === 'matched'), result: summary.length === 1 ? summary[0].result : null,
    });
  }
  // Note: keep stores a derived record in the local analysis list (its own state; no source, offer, flag or release is touched).
  function keep(d) {
    if (!d || d.type !== 'ANALYSIS') return null;
    const i = results.findIndex((x) => x.id === d.id);
    if (i >= 0) results.splice(i, 1);
    results.push(clone(d));
    while (results.length > RESULT_CAP) results.shift();
    return d.id;
  }

  O.analysis = {
    profiles: () => [...profiles.values()],
    profile: profileOf,
    addProfile,
    measure,
    sigma: (profileId, e) => { const p = profileOf(profileId); return p ? round(sigmaOf(p, e || {}), 3) : null; },
    limits: (profileId, m) => { const p = profileOf(profileId); return p ? limitsOf(p, m) : null; },
    describe,
    thresholds,
    pulse,
    evaluate,
    keep,
    results: () => results.map(clone),
    forecastFrame,
    parseForecast,
  };

  O.persist.register('analysis', {
    save: () => ({ v: 1, seed, added: [...profiles.values()].filter((p) => !seeded.has(p.id)).map(clone), results: results.map(clone) }),
    load(d) {
      if (!d) return;
      seed = (d.seed >>> 0) || seed;
      for (const p of d.added || []) addProfile(p);
      results.length = 0;
      for (const r of d.results || []) results.push(clone(r));
    },
  });
  O.audit.register('analysis', { list: () => [...profiles.values()], required: ['id', 'class', 'calibration', 'minSamples', 'qualityMin', 'consistencySigma', 'sourcePeriodS', 'sourceWindowS', 'uncertaintyModel', 'timingMarginS'] });

  // Note: SCENARIO DATA begin analysis-profiles
  const PROFILE_SEED = [
    {
      id: 'limb-point', title: 'Point source at a limb', class: 'point-source',
      calibration: { before: true, after: true, maxAgeS: null }, minSamples: 2, qualityMin: 0.55, sigmaMax: 1.5, pointingMaxDeg: null, eclipse: 'allow',
      consistencySigma: 2, sourcePeriodS: 2400, sourceWindowS: 360, timingMarginS: 2, combine: 'inverse-variance',
      uncertaintyModel: { kind: 'exposure', baseSigma: 0.3, refDurationS: 40, minDurationS: 5, pointingRefDeg: 0.05, qualityFloor: 0.3, instrumentFactor: { 'science.survey_imager': 4 } },
    },
  ];
  // Note: SCENARIO DATA end analysis-profiles

  H.addModule({
    name: 'ops-analysis',
    order: 99.3,
    headless: true,
    label: 'Analysis profiles',
    init() {
      seed = O.rng.state() >>> 0;
      for (const row of PROFILE_SEED) { const r = addProfile(row); if (r.ok) seeded.add(row.id); else H.error('profile ' + row.id + ': ' + r.why); }
    },
  });
})();
} catch (e) { __halcyonFileError("94b-ops-analysis.js", e); } }
