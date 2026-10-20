'use strict';
/* ==== 94e-ops-science.js ==== */
window.__halcyonFile = "94e-ops-science.js";
{ try {
// Note: C-017/C-018 display data: saved schedules from the parsed plan (O.plans), forecast comparison rows and the reception/acquisition margin check; read-only, no events, no state.
// Note: this file holds mechanism only; scenario numbers sit in the marked SCENARIO DATA region and no story id appears in it.
(() => {
  const O = H.ops;
  if (!O) return;
  const UNKNOWN = 'Unknown / resolved when triggered';

  // Note: SCENARIO DATA begin science-margins
  // Note: prospective receipt must precede acquisition by MORE than this ship-clock margin (G13); the equal case fails.
  const MARGINS = { prospectiveS: 2 };
  // Note: SCENARIO DATA end science-margins

  const fin = Number.isFinite;
  const round6 = (x) => Math.round(x * 1e6) / 1e6;
  function durText(s) {
    if (!fin(s)) return UNKNOWN;
    if (s >= 172800 && s % 86400 === 0) return s / 86400 + ' d';
    if (s >= 3600 && s % 3600 === 0 && s < 172800) return s / 3600 + ' h';
    if (s >= 60 && s % 60 === 0) return s / 60 + ' min';
    return O.fmtNum ? O.fmtNum(s) + ' s' : s + ' s';
  }
  const timeText = (t) => (fin(t) ? O.clock.fmt(t) : UNKNOWN);
  function valText(v) {
    if (v === null || v === undefined) return '-';
    if (O.isQty && O.isQty(v)) return O.qtyFormat(v);
    if (typeof v === 'object') return v.ref !== undefined ? String(v.ref) : v.time !== undefined ? String(Math.floor(v.time / 60)).padStart(2, '0') + ':' + String(v.time % 60).padStart(2, '0') : JSON.stringify(v);
    return String(v);
  }

  // ------------------------------------------------------------ installed trigger (only what the resolved plan establishes)
  // Note: a trigger is known only when the plan says so and carries a next time or period; a condition, event or dynamic value stays unknown.
  function triggerView(t) {
    t = t || { kind: 'manual', next: null, unknown: false, text: '' };
    const known = !t.unknown && (t.kind === 'manual' || fin(t.next) || (t.kind === 'controller' && fin(t.period)));
    const out = { kind: t.kind, text: t.text || '', known, nextAt: null, nextText: UNKNOWN, period: fin(t.period) ? t.period : null, periodText: null, display: '' };
    if (!known) {
      out.display = (t.text ? t.text + ' · ' : '') + UNKNOWN;
      return out;
    }
    if (t.kind === 'manual') { out.nextText = 'not scheduled'; out.display = 'Started by hand · nothing is scheduled'; return out; }
    if (t.kind === 'controller') { out.periodText = durText(t.period); out.nextText = 'continuous'; out.display = (t.text ? t.text + ' · ' : '') + 'runs every ' + out.periodText; return out; }
    out.nextAt = t.next;
    out.nextText = timeText(t.next);
    out.periodText = out.period !== null ? durText(out.period) : null;
    out.display = (t.text || t.kind) + ' · next ' + out.nextText + (out.periodText ? ' · repeats every ' + out.periodText : '');
    return out;
  }

  function opView(op, i) {
    const dev = op.device === null || op.device === undefined ? null : String(op.device);
    const args = Object.keys(op.args || {}).map((k) => ({ name: k, known: !op.args[k].unknown, text: op.args[k].unknown ? UNKNOWN : valText(op.args[k].value) }));
    const label = (dev === null ? 'device ' + UNKNOWN : dev) + '.' + op.member;
    return { n: i + 1, kind: op.kind, device: dev, member: op.member, label, args, conditional: !!op.conditional, known: !op.unknown, via: (op.path || []).map((p) => p.program).join(' > '), text: label + (args.length ? ' (' + args.map((a) => a.name + ' = ' + a.text).join(', ') + ')' : '') + (op.conditional ? ' · only if its condition holds' : '') };
  }

  // Note: duration providers are registered by the analysis model; a plan without a resolving provider shows the duration as unknown.
  const providers = [];
  // Note: SCENARIO DATA begin science-acquisition-ops
  const ACQ = { member: 'observe', durationArg: 'duration', targetArg: 'target', calibratorRole: 'calibrator' };
  // Note: SCENARIO DATA end science-acquisition-ops
  // Note: the observe operations of a resolved plan in plan order, each with its duration and the offset at which it ends (sequential, from the first start); one unknown duration makes every later end unknown.
  function acquisitionOps(plan) {
    const out = [];
    let at = 0;
    for (const op of (plan && plan.ops) || []) {
      if (op.member !== ACQ.member) continue;
      const d = op.args && op.args[ACQ.durationArg];
      const durationS = d && !d.unknown && O.isQty && O.isQty(d.value) ? O.qtyIn(d.value, 's') : null;
      const tg = op.args && op.args[ACQ.targetArg];
      const target = tg && !tg.unknown && typeof tg.value === 'string' ? tg.value : null;
      const model = target && O.flight && O.flight.model ? O.flight.model(target) : null;
      at = at !== null && fin(durationS) ? at + durationS : null;
      out.push({ target, role: model ? model.role : null, durationS, endOffsetS: at });
    }
    return out;
  }
  // Note: the duration of a plan is the sum of its observe operations; no resolving duration means unknown.
  providers.push((plan) => {
    const ops = acquisitionOps(plan);
    if (!ops.length || ops.some((o) => !fin(o.durationS))) return null;
    return { s: ops.reduce((a, o) => a + o.durationS, 0), source: 'observe exposures of the resolved plan' };
  });
  function durationOf(plan) {
    for (const f of providers) {
      let r = null;
      try { r = f(plan); } catch (e) { r = null; }
      if (r && fin(r.s)) return { s: r.s, text: durText(r.s), source: r.source || null };
    }
    return { s: null, text: UNKNOWN, source: null };
  }

  const short = (id) => String(id || '').replace(/^c-/, '').slice(0, 8);
  // ------------------------------------------------------------ view of one resolved plan
  function view(plan, opts) {
    if (!plan) return null;
    opts = opts || {};
    const trig = triggerView(plan.trigger);
    const entries = (plan.entries || []).map((e) => Object.assign(triggerView(e.trigger), { ops: (e.ops || []).map(opView) }));
    const ops = (plan.ops || []).map(opView);
    const deps = (plan.deps || []).map((d) => ({ program: d.program, name: d.name, rev: d.rev, contentId: d.contentId, text: d.name + ' r' + d.rev + ' (' + short(d.contentId) + ')' }));
    const dur = durationOf(plan);
    let stale = null;
    if (opts.frozen && O.plans && O.plans.stale) { try { stale = O.plans.stale(opts.frozen); } catch (e) { stale = null; } }
    const rows = [];
    rows.push({ label: 'Installed trigger', value: trig.display, status: trig.known ? 'known' : 'unknown' });
    if (trig.kind === 'at' || trig.kind === 'every') rows.push({ label: 'Next start', value: trig.nextText, status: trig.known ? 'known' : 'unknown' });
    entries.forEach((e) => rows.push({ label: 'Also starts', value: e.display, status: e.known ? 'known' : 'unknown' }));
    if (deps.length) rows.push({ label: 'Calls', value: deps.map((d) => d.text).join(' · '), status: 'known' });
    ops.forEach((o, i) => rows.push({ label: i ? '' : 'Operations', value: o.text, status: o.known ? 'known' : 'unknown' }));
    if (!ops.length) rows.push({ label: 'Operations', value: plan.unknown && plan.unknown.length ? UNKNOWN : 'none resolved', status: plan.unknown && plan.unknown.length ? 'unknown' : 'known' });
    rows.push({ label: 'Duration', value: dur.text, status: dur.s === null ? 'unknown' : 'known' });
    (plan.unknown || []).forEach((u, i) => rows.push({ label: i ? '' : 'Unresolved', value: u, status: 'unknown' }));
    if (stale && stale.stale) rows.push({ label: 'Changed since saved', value: 'a saved plan no longer matches the installed source: ' + stale.differences.map((d) => d.path).join(', '), status: 'unknown' });
    return { planId: plan.planId, root: plan.root, trigger: trig, entries, ops, deps, duration: dur, unknown: (plan.unknown || []).slice(), stale, unknownText: UNKNOWN, rows };
  }

  // Note: schedule(programId) resolves the installed revision now (pure read); text may be given to show a draft the same way.
  function schedule(programId, opts) {
    opts = opts || {};
    let plan = null;
    if (typeof opts.text === 'string') plan = O.plans.resolve(opts.text, { near: programId, program: programId });
    else plan = O.prog.plan(programId, { at: opts.at });
    if (!plan) return null;
    const frozen = O.plans.forProgram ? O.plans.forProgram(programId) : null;
    const v = view(plan, { frozen: frozen && frozen.planId !== plan.planId ? frozen : null });
    v.programId = programId;
    return v;
  }
  // Note: every installed program that starts itself, with its trigger as resolved (Ops monitoring of both hosts).
  function installed() {
    const out = [];
    for (const p of O.prog.list()) {
      if (!p || p.activeRev === null || p.activeRev === undefined || p.kind === 'procedure' || p.kind === 'binding') continue;
      const s = schedule(p.id);
      if (s) out.push({ id: p.id, host: p.host || null, kind: p.kind, trigger: s.trigger, rows: s.rows });
    }
    return out;
  }

  // ------------------------------------------------------------ margin check (G13: more than the ship-clock margin, unknown stays unknown)
  function margin(readyAt, needBy, o) {
    o = o || {};
    const req = fin(o.requiredS) ? o.requiredS : MARGINS.prospectiveS;
    if (!fin(readyAt) || !fin(needBy)) return { status: 'unknown', ok: null, marginS: null, requiredS: req, text: UNKNOWN };
    const m = round6(needBy - readyAt);
    const ok = m > req;
    return { status: ok ? 'met' : 'short', ok, marginS: m, requiredS: req, text: ok ? m + ' s margin, more than the ' + req + ' s required' : m + ' s margin, not more than the ' + req + ' s required' };
  }
  // Note: checks = [{id,label,readyAt,needBy,requiredS?}] evaluated independently; one unknown never hides another.
  function margins(checks) {
    return (checks || []).map((c) => Object.assign({ id: c.id, label: c.label }, margin(c.readyAt, c.needBy, c)));
  }

  // ------------------------------------------------------------ reception program: configured timings from the real parse
  // Note: SCENARIO DATA begin science-step-kinds
  const STEP_KINDS = { next_window: 'contact', receive: 'receive' };
  // Note: SCENARIO DATA end science-step-kinds
  function reception(programId, opts) {
    opts = opts || {};
    const g = O.prog.get(programId);
    if (!g || !g.active) return null;
    const parsed = O.lang.parse(g.active.text);
    if (!parsed.ok || !parsed.ast) return null;
    const ast = parsed.ast;
    const dflt = {};
    for (const d of ast.settings) { const v = d.value && d.value.t === 'qty' ? O.qty(d.value.dim, d.value.num, d.value.unit) : null; dflt[d.name] = v; }
    const durOfExpr = (e) => {
      if (!e) return null;
      if (e.t === 'qty') return O.qtyIn(O.qty(e.dim, e.num, e.unit), 's');
      if (e.t === 'name' && dflt[e.path] && O.isQty(dflt[e.path])) return O.qtyIn(dflt[e.path], 's');
      return null;
    };
    const steps = [];
    let gapS = null;
    O.lang.walkSteps(ast.steps, (n) => {
      if (n.op === 'WAIT') {
        const s = n.mode === 'until' ? null : durOfExpr(n.expr);
        if (s !== null) { steps.push({ step: n.step, kind: 'wait', durationS: s, text: 'wait ' + durText(s) }); if (gapS === null) gapS = s; }
        else steps.push({ step: n.step, kind: 'wait', durationS: null, text: n.mode === 'until' ? 'wait until its condition holds' : 'wait for completion · ' + UNKNOWN });
      } else if (n.op === 'CALL') {
        const member = String(n.target.path).split('.').pop();
        steps.push({ step: n.step, kind: STEP_KINDS[member] || 'call', durationS: null, text: n.target.path });
      }
      return true;
    });
    const win = opts.windows || (O.flight && O.flight.windows ? O.flight.windows(4) : []);
    const t0 = fin(opts.at) ? opts.at : O.clock.t;
    const first = win.find((w) => fin(w.close) && w.close > t0) || null;
    const rows = [];
    rows.push({ label: 'First contact', value: first ? timeText(Math.max(first.open, t0)) + ' (window ' + timeText(first.open) + ' to ' + timeText(first.close) + ')' : UNKNOWN, status: first ? 'known' : 'unknown' });
    steps.forEach((s, i) => rows.push({ label: i ? '' : 'Steps', value: (s.step !== undefined ? s.step + ' ' : '') + s.text, status: s.kind === 'wait' && s.durationS === null ? 'unknown' : 'known' }));
    rows.push({ label: 'Configured gap', value: gapS === null ? UNKNOWN : durText(gapS), status: gapS === null ? 'unknown' : 'known' });
    rows.push({ label: 'Later transfers', value: UNKNOWN, status: 'unknown' });
    return { programId, rev: g.active.rev, steps, gapS, firstWindow: first, firstReceiveAt: first ? Math.max(first.open, t0) : null, rows };
  }

  // Note: margin check of a reception program against an acquisition plan: reception ready at its first real contact, acquisition starting at the plan trigger; extra receipts and later transfers are passed in as checks.
  function holdMargin(receptionId, acquisitionId, opts) {
    opts = opts || {};
    const rc = reception(receptionId, opts);
    const sc = acquisitionId ? schedule(acquisitionId, opts) : null;
    const acqAt = sc && sc.trigger.known ? sc.trigger.nextAt : null;
    const checks = [{ id: 'reception-before-acquisition', label: 'Reception starts before the acquisition starts', readyAt: rc ? rc.firstReceiveAt : null, needBy: acqAt }];
    // Note: later transfers follow the first one by the configured gap; each must also be in before the acquisition starts.
    const nTransfers = rc ? rc.steps.filter((x) => x.kind === 'receive').length : 0;
    for (let i = 1; i < nTransfers; i++) checks.push({ id: 'transfer-' + (i + 1) + '-before-acquisition', label: 'Transfer ' + (i + 1) + ' is in before the acquisition starts', readyAt: rc && fin(rc.firstReceiveAt) && fin(rc.gapS) ? rc.firstReceiveAt + i * rc.gapS : null, needBy: acqAt });
    // Note: calibration and exposure completion come from the plan's observe operations and must finish before the next contact window closes.
    const plan = acquisitionId ? (typeof opts.text === 'string' ? O.plans.resolve(opts.text, { near: acquisitionId, program: acquisitionId }) : O.prog.plan(acquisitionId, { at: opts.at })) : null;
    const aops = acquisitionOps(plan);
    const win = opts.windows || (O.flight && O.flight.windows ? O.flight.windows(4) : []);
    const nextWin = fin(acqAt) ? win.find((w) => fin(w.close) && w.close > acqAt) || null : null;
    const closeAt = nextWin ? nextWin.close : null;
    if (aops.length) {
      const last = aops[aops.length - 1];
      checks.push({ id: 'exposures-complete-before-contact-closes', label: 'The last exposure completes before the next contact closes', readyAt: fin(acqAt) && last.endOffsetS !== null ? acqAt + last.endOffsetS : null, needBy: closeAt });
      for (const o of aops) if (o.role === ACQ.calibratorRole) checks.push({ id: 'calibration-' + o.target + '-complete', label: 'Calibration ' + o.target + ' completes before the next contact closes', readyAt: fin(acqAt) && o.endOffsetS !== null ? acqAt + o.endOffsetS : null, needBy: closeAt });
    }
    for (const c of opts.checks || []) checks.push(c);
    const list = margins(checks);
    const rows = list.map((m, i) => ({ label: i ? '' : 'Margin', value: m.label + ': ' + m.text, status: m.status === 'unknown' ? 'unknown' : m.ok ? 'known' : 'short' }));
    return { reception: rc, acquisition: sc, margins: list, rows };
  }

  // ------------------------------------------------------------ forecast comparison rows (independent forecast shown apart from the local plan)
  const OUTCOME_TEXT = { supported: 'Supported', inconclusive: 'Inconclusive', mismatched: 'Mismatched', unavailable: 'Unavailable' };
  const FORECAST_TEXT = { matched: 'Forecast received in time and consistent', late: 'Forecast received too late', mismatched: 'Forecast contradicts the measurement', absent: 'No independent forecast' };
  const sTime = (x) => (fin(x) ? (Math.round(x * 10) / 10) + ' s' : UNKNOWN);
  // Note: d is an O.analysis.evaluate result; each forecast keeps its own state (matched, late, mismatched, absent) apart from the local plan.
  function comparisonRows(d, planView) {
    const rows = [];
    if (!d) rows.push({ label: 'Independent forecast', value: FORECAST_TEXT.absent, status: 'unknown' });
    else {
      rows.push({ label: 'Evidence', value: OUTCOME_TEXT[d.verdict] || String(d.verdict), status: d.verdict === 'supported' ? 'known' : 'unknown' });
      if (!(d.forecasts || []).length) rows.push({ label: 'Independent forecast', value: FORECAST_TEXT.absent, status: 'unknown' });
      (d.forecasts || []).forEach((f, i) => {
        rows.push({ label: i ? '' : 'Independent forecast', value: (FORECAST_TEXT[f.state] || String(f.state)) + (fin(f.receivedAt) ? ' · received ' + timeText(f.receivedAt) : ''), status: f.state === 'matched' ? 'known' : f.state === 'late' ? 'short' : 'unknown' });
        if (fin(f.leadS) || fin(f.marginS)) rows.push({ label: '', value: 'Receipt margin: ' + sTime(f.leadS) + ' before the exposure, more than ' + sTime(f.marginS) + ' required', status: f.state === 'late' ? 'short' : 'known' });
      });
      (d.reasons || []).forEach((r, i) => rows.push({ label: i ? '' : 'Because', value: [r.code, r.detail].filter(Boolean).join(' · '), status: 'unknown' }));
    }
    if (planView) rows.push({ label: 'Local plan', value: planView.trigger.display, status: planView.trigger.known ? 'known' : 'unknown' });
    return rows;
  }
  // Note: compare() asks the evaluator (read only); the local schedule is shown only as the plan row, never as the forecast.
  function compare(profileId, recordIds, forecastIds, programId) {
    if (!O.analysis || !O.analysis.evaluate) return { derived: null, rows: comparisonRows(null, null) };
    const derived = O.analysis.evaluate(profileId, recordIds || [], forecastIds || []);
    const pv = programId ? schedule(programId) : null;
    return { derived, rows: comparisonRows(derived, pv) };
  }

  // ------------------------------------------------------------ flight alternative rows (read only)
  function maneuverRows(c) {
    if (!c || !c.ok) return [{ label: 'Alternative', value: (c && c.text) || (O.flight && O.flight.NO_PROPOSAL) || 'No validated maneuver proposal', status: 'unknown' }];
    const ch = c.change;
    const rows = [
      { label: 'Burn', value: timeText(c.plan.start) + ' to ' + timeText(c.plan.end) + ' · period ' + (c.plan.periodChangeS >= 0 ? '+' : '') + Math.round(c.plan.periodChangeS) + ' s', status: 'known' },
      { label: 'Usable contacts', value: ch.usableBefore + ' now, ' + ch.usableAfter + ' after the burn', status: ch.usableAfter < ch.usableBefore ? 'short' : 'known' },
      { label: 'First contact', value: ch.firstOpenShiftS === null ? UNKNOWN : (ch.firstOpenShiftS >= 0 ? '+' : '') + Math.round(ch.firstOpenShiftS) + ' s', status: ch.firstOpenShiftS === null ? 'unknown' : 'known' },
      { label: 'Contact margin', value: ch.contactMarginS === null ? UNKNOWN : Math.round(ch.contactMarginS) + ' s over the receiver acquisition (now ' + (ch.contactMarginBeforeS === null ? UNKNOWN : Math.round(ch.contactMarginBeforeS) + ' s') + ')', status: ch.contactMarginS === null ? 'unknown' : ch.contactMarginS > 0 ? 'known' : 'short' },
    ];
    if (c.lost.length) rows.push({ label: 'Contacts lost', value: c.lost.join(', '), status: 'short' });
    // Note: eclipse and observation windows of the same alternative, from the flight model and its target models.
    if (c.eclipses) rows.push({ label: 'Eclipse', value: c.eclipses.before.length + ' now, ' + c.eclipses.after.length + ' after the burn in ' + durText(c.eclipses.horizonS) + ' · first entry ' + (ch.eclipseFirstShiftS === null ? UNKNOWN : (ch.eclipseFirstShiftS >= 0 ? '+' : '') + Math.round(ch.eclipseFirstShiftS) + ' s') + ' · total ' + durText(Math.round(ch.eclipseTotalBeforeS)) + ' to ' + durText(Math.round(ch.eclipseTotalAfterS)), status: 'known' });
    for (const o of c.observations || []) rows.push({ label: 'Observation ' + o.target, value: o.before.length + ' windows now, ' + o.after.length + ' after the burn · first open ' + (o.firstOpenShiftS === null ? UNKNOWN : (o.firstOpenShiftS >= 0 ? '+' : '') + Math.round(o.firstOpenShiftS) + ' s') + ' · total ' + durText(Math.round(o.totalBeforeS)) + ' to ' + durText(Math.round(o.totalAfterS)), status: o.after.length < o.before.length ? 'short' : 'known' });
    return rows;
  }
  // ------------------------------------------------------------ on-demand pairs (no keep, no timer, no state)
  // Note: a local observation record carries typed measurements of a profile; a forecast is a received external record whose predictions parse; both are read from the record store at view time.
  const parsedMemo = new Map();
  function forecastOf(r) {
    if (!(r.origin && r.origin.kind === 'received' && r.origin.external === true)) return null;
    const hit = parsedMemo.get(r.contentId);
    if (hit !== undefined) return hit;
    const f = O.analysis.parseForecast(r);
    const out = f.ok ? f : null;
    if (r.contentId) { if (parsedMemo.size > 200) parsedMemo.clear(); parsedMemo.set(r.contentId, out); }
    return out;
  }
  // Note: compatible = some prediction names the subject and quantity of a target measurement in the observation set; titles and ids are never compared.
  function compatible(f, ms) {
    return f.predictions.some((pr) => ms.some((m) => m.calibrationRole === 'target' && m.target === pr.subject && m.quantity === pr.quantity));
  }
  function eligiblePairs() {
    if (!O.analysis || !O.analysis.evaluate || !O.records || !O.records.list) return [];
    const recs = O.records.list();
    const forecasts = [];
    const byProfile = new Map();
    for (const r of recs) {
      const f = forecastOf(r);
      if (f) { forecasts.push({ r, f }); continue; }
      if (r.origin && r.origin.external === true) continue;
      const ms = r.data && Array.isArray(r.data.measurements) ? r.data.measurements : [];
      for (const m of ms) {
        if (!m || typeof m.profile !== 'string') continue;
        const e = byProfile.get(m.profile) || { ids: new Set(), ms: [], hasTarget: false };
        e.ids.add(r.id); e.ms.push(m); if (m.calibrationRole === 'target') e.hasTarget = true;
        byProfile.set(m.profile, e);
      }
    }
    const pairs = [];
    for (const [profileId, e] of byProfile) {
      if (!e.hasTarget || !O.analysis.profile(profileId)) continue;
      const ids = [...e.ids].sort();
      const fs = forecasts.filter((x) => compatible(x.f, e.ms)).map((x) => x.r.id).sort();
      if (!fs.length) pairs.push({ profileId, ids, forecastIds: [] });
      for (const fid of fs) pairs.push({ profileId, ids, forecastIds: [fid] });
    }
    return pairs;
  }
  // Note: cache key = profile content plus, per input, its contentId, completed receipt times and availability; nothing else changes the result.
  const evalCache = new Map();
  function pairKey(pr) {
    const rk = (id) => { const r = O.records.get(id); return r ? [r.contentId, (r.receipts || []).filter((x) => x.complete).map((x) => x.t), O.records.available(id), O.records.verify(id)] : null; };
    const p = O.analysis.profile(pr.profileId);
    const pl = pr.forecastIds.map((id) => { const r = O.records.get(id); const f = r ? O.analysis.parseForecast(r) : null; const ref = f && f.ok && f.references && f.references.planId; return ref ? !!(O.plans && O.plans.get && O.plans.get(ref)) : null; });
    return O.ident.contentId({ p: p ? p.id : null, pc: O.ident.contentId(p || {}), ids: pr.ids.map(rk), f: pr.forecastIds.map(rk), pl, models: O.flight && O.flight.models ? O.flight.models().length : 0 });
  }
  function evaluatePair(pr) {
    const key = pairKey(pr);
    let d = evalCache.get(key);
    if (!d) {
      d = O.analysis.evaluate(pr.profileId, pr.ids, pr.forecastIds);
      if (evalCache.size > 100) evalCache.clear();
      evalCache.set(key, d);
    }
    return d;
  }
  // Note: comparisons come from the stored records at view time (read-only evaluate, small cache); results kept earlier are added when no live pair has the same result id; none gives the absent wording.
  function comparisons() {
    const live = [];
    for (const pr of eligiblePairs()) { const d = evaluatePair(pr); live.push({ id: d.id, profileId: pr.profileId, forecastIds: pr.forecastIds, verdict: d.verdict, rows: comparisonRows(d, null) }); }
    const kept = O.analysis && O.analysis.results ? O.analysis.results() : [];
    for (const d of kept) if (!live.some((x) => x.id === d.id)) live.push({ id: d.id, profileId: d.profileId, forecastIds: (d.inputs || []).filter((i) => i.kind === 'forecast').map((i) => i.ref.slice(9)), verdict: d.verdict, rows: comparisonRows(d, null) });
    if (!live.length) return [{ id: null, rows: comparisonRows(null, null) }];
    return live;
  }
  // Note: one comparison per planned burn that has not ended; none gives the validated-proposal wording. Nothing is executed.
  function maneuvers() {
    const plans = O.flight && O.flight.pendingPlans ? O.flight.pendingPlans() : [];
    if (!plans.length) return [{ id: null, rows: maneuverRows(null) }];
    return plans.map((p) => ({ id: p.id, rows: maneuverRows(O.flight.compareManeuver({ plan: p })) }));
  }

  O.science = {
    UNKNOWN,
    view,
    schedule,
    installed,
    rows: (programId, opts) => { const s = schedule(programId, opts); return s ? s.rows : []; },
    triggerView,
    margin,
    margins,
    marginRequiredS: () => MARGINS.prospectiveS,
    reception,
    holdMargin,
    comparisonRows,
    compare,
    maneuverRows,
    maneuvers,
    comparisons,
    eligiblePairs,
    acquisitionOps,
    durations: { register: (fn) => { if (typeof fn === 'function') providers.push(fn); } },
  };

  H.addModule({
    name: 'ops-science',
    order: 99.4,
    headless: true,
    label: 'Science display data',
    init() {},
  });
})();
} catch (e) { __halcyonFileError("94e-ops-science.js", e); } }
