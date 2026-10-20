'use strict';
/* ==== 87w-ops-work.js ==== */
window.__halcyonFile = "87w-ops-work.js";
{ try {
// Note: category-neutral, read-only work-order model (spec G3, I1, I2). Runs in the simulation worker (truth) and in the main thread (mirror reads via the worker bridge).
// Note: rows are derived from the operation register, installed-subscription event ancestry and run records; nothing here stores campaign state or dispatches work.
(() => {
  const O = H.ops;
  if (!O) { H.error('87w-ops-work: H.ops core missing'); return; }
  const safe = (fn, dflt) => { try { const v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } };
  const idOf = (v) => (v && typeof v === 'object' ? (v.ref || v.id || null) : (v === undefined ? null : v));
  const W = (O.work = {});

  // ------------------------------------------------------------ category registry
  // Note: a category = {id, label, entries [{iface, member}], executorKind, executor(ctx), verbs, roles, name(ctx), phases {'IFACE.member': label|fn(child, ctx)}, progress(ctx), needs(ctx), abort(ctx), estimate(ctx)}; it never lists scenario ids.
  const CATS = [];
  W.define = (c) => {
    if (!c || !c.id || !Array.isArray(c.entries)) { H.error('work.define: needs id and entries'); return null; }
    const i = CATS.findIndex((x) => x.id === c.id);
    if (i >= 0) CATS.splice(i, 1);
    CATS.push(Object.assign({ label: c.id, executorKind: 'equipment', verbs: {}, roles: {}, phases: {} }, c));
    return c;
  };
  W.categories = () => CATS.map((c) => ({ id: c.id, label: c.label, executorKind: c.executorKind, entries: c.entries.map((e) => Object.assign({}, e)) }));
  O.audit.register('work', { list: () => W.categories(), required: ['id', 'label', 'entries'] });
  // Note: extra conditions other owners may contribute: {id, applies(ctx), evaluate(ctx) -> {label, state: met|unmet|unknown, detail, source, links}}.
  const CONDS = [];
  W.addCondition = (c) => { if (c && c.id && typeof c.evaluate === 'function') { const i = CONDS.findIndex((x) => x.id === c.id); if (i >= 0) CONDS.splice(i, 1); CONDS.push(c); } };
  const ifaceCodes = (dev) => (dev && dev.interfaces ? dev.interfaces.map((i) => i.code) : []);
  const catFor = (o) => {
    const dev = O.equip.get(o.device);
    if (!dev) return null;
    const codes = ifaceCodes(dev);
    return CATS.find((c) => c.entries.some((e) => e.member === o.member && codes.includes(e.iface))) || null;
  };
  const human = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase());

  // ------------------------------------------------------------ labels and authorized observations
  const labelOf = (ref) => {
    ref = idOf(ref);
    if (ref === null || ref === undefined) return null;
    if (typeof ref !== 'string') return String(ref);
    const e = O.equip.get(ref);
    if (e && e.label && e.label !== ref) return e.label;
    const st = O.stores && O.stores.item ? safe(() => O.stores.item(ref), null) : null;
    if (st && (st.label || st.name)) return st.label || st.name;
    const r = O.records && O.records.get ? O.records.get(ref) : null;
    if (r && r.title && r.title !== ref) return r.title;
    return ref;
  };
  // Note: last good sample per observer/device/field; an unreachable path shows it as Last sample and never as current.
  const lastSeen = new Map();
  function observe(term, dev, field) {
    if (!dev || !term) return { reachable: false, sample: null, known: false };
    const r = safe(() => O.equip.observe(dev, field, { terminal: term }), { reachable: false, sample: null });
    const key = term + '|' + dev + '|' + field;
    if (r.reachable && r.sample && r.sample.quality !== 'none') {
      lastSeen.set(key, { v: r.sample.v, t: r.sample.t, src: r.sample.src, quality: r.sample.quality });
      if (lastSeen.size > 600) lastSeen.delete(lastSeen.keys().next().value);
      return { reachable: true, sample: r.sample, known: true };
    }
    const last = lastSeen.get(key) || null;
    return { reachable: !!r.reachable, sample: last ? Object.assign({}, last, { quality: 'stale' }) : null, known: !!last, stale: true };
  }
  const plain = (v) => (O.isQty(v) ? v.v : v);

  // ------------------------------------------------------------ ancestry
  const entryState = () => safe(() => O.services.state().entry, {}) || {};
  const subOf = (id, ev) => {
    if (!id) return null;
    const [program, source, event] = String(id).split(':');
    const src = (ev && ev.source) || source;
    return safe(() => O.events.subscribers(src, (ev && ev.event) || event).find((s) => s.id === id), null) || { id, program, source, event };
  };
  const controlOf = (ev) => {
    if (!ev) return null;
    const og = ev.origin || {};
    if (og.control) return og.control;
    return safe(() => (O.controls.get(ev.source) ? ev.source : null), null);
  };
  // Note: child operations come from the run's issued-operation register (the bounded trace may be flooded by WAIT samples); the interface is the one of the called device that declares the member.
  function childCalls(jr) {
    if (!jr) return [];
    const stepOf = new Map();
    for (const v of Object.values(jr.issued || {})) if (v && v.op) stepOf.set(v.op, v.step);
    const out = [];
    for (const id of jr.ops || []) {
      const o = safe(() => O.op.get(id), null);
      if (!o) continue;
      const dev = O.equip.get(o.device);
      const iface = ifaceCodes(dev).find((c) => { const m = safe(() => O.catalog.member(c, 1, o.member), null); return m && m.kind === 'op'; }) || null;
      out.push({ step: stepOf.get(id), t: o.created, op: id, key: iface ? iface + '.' + o.member : o.member, member: o.member, iface, argsText: Object.keys(o.args || {}).map((k) => k + ' = ' + (labelOf(o.args[k]) || '')).join(' '), device: o.device });
    }
    return out;
  }
  // Note: steps still ahead of a waiting job run, read from its installed source revision; labelled pending, never shown as done.
  function pendingSteps(jr) {
    if (!jr || !(jr.status === 'running' || jr.status === 'waiting' || jr.status === 'queued')) return [];
    const p = safe(() => O.prog.get(jr.program), null);
    const text = p && p.active && p.active.rev === jr.rev ? p.active.text : null;
    if (!text) return [];
    const out = [];
    for (const line of String(text).split('\n')) {
      const m = /^\s*(\d{3}) {2}([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/i.exec(line);
      if (!m || +m[1] <= (jr.step || 0)) continue;
      const loc = jr.locals && jr.locals[m[2]];
      const types = loc && loc.type ? String(loc.type).split('|') : [];
      const iface = types.find((c) => safe(() => O.catalog.member(c, 1, m[3]), null)) || types[types.length - 1] || null;
      if (iface) out.push({ step: +m[1], key: iface + '.' + m[3], member: m[3], iface });
    }
    return out;
  }
  const callerTimeout = (cr) => {
    if (!cr) return { status: null };
    const wt = cr.wait && cr.wait.timeout !== undefined ? { seconds: cr.wait.timeout, deadline: cr.wait.deadline } : null;
    const dg = cr.diag && typeof cr.diag === 'object' ? cr.diag : null;
    const timedOut = !!(dg && dg.code === 'R-WAIT-0001');
    return { status: cr.status, wait: wt, timedOut, detail: timedOut ? dg.detail || null : null };
  };

  // ------------------------------------------------------------ phases (child operation -> actual phase label)
  const PHASE = {
    'ROB_DRV.claim': { label: 'Waiting for the robot to be free', kind: 'queued' },
    'ROB_DRV.estimate': { label: 'Planning route and energy', kind: 'planning' },
    'ROB_DRV.reserve': { label: 'Reserving spare', kind: 'collecting' },
    'ROB_DRV.retrieve': { label: 'Collecting spare', kind: 'collecting' },
    'ROB_DRV.pretest': { label: 'Testing spare', kind: 'collecting' },
    'ROB_DRV.travel': { label: 'Travelling', kind: 'travelling' },
    'ROB_DRV.remove_module': { label: 'Removing installed module', kind: 'tool' },
    'ROB_DRV.install_module': { label: 'Installing replacement module', kind: 'tool' },
    'ROB_DRV.check_link': { label: 'Checking connection', kind: 'check' },
    'ROB_DRV.deposit_removed': { label: 'Returning removed module to stores', kind: 'returning' },
    'ROB_DRV.restock': { label: 'Returning spare to its locker', kind: 'returning' },
    'ROB_DRV.release': { label: 'Releasing robot', kind: 'returning' },
    'ROB_DRV.inspect': { label: 'Inspecting equipment', kind: 'tool' },
    'ROB_DRV.survey': { label: 'Surveying', kind: 'tool' },
    'ROB_DRV.report': { label: 'Reporting outcome', kind: 'check' },
    'DCK_DRV.lock_cycle': { label: 'Cycling airlock', kind: 'airlock' },
    'FAB_DRV.reserve_inputs': { label: 'Reserving inputs', kind: 'collecting' },
    'FAB_DRV.claim': { label: 'Waiting for the fabricator', kind: 'queued' },
    'FAB_DRV.build': { label: 'Building units', kind: 'tool' },
    'FAB_DRV.release_inputs': { label: 'Releasing unused inputs', kind: 'returning' },
    'RX_DRV.await_contact': { label: 'Waiting for the contact', kind: 'queued' },
    'RX_DRV.transfer': { label: 'Receiving package', kind: 'tool' },
    'REC_DRV.write_copy': { label: 'Writing copy', kind: 'tool' },
    'NET_DRV.switch_uplink': { label: 'Switching uplink', kind: 'tool' },
  };
  function phaseInfo(call, cat, ctx) {
    const d = (cat && cat.phases && cat.phases[call.key]) || PHASE[call.key] || { label: human(call.member), kind: 'step' };
    const base = typeof d === 'function' ? d(call, ctx) : d;
    return { label: base.label, kind: base.kind || 'step' };
  }

  // ------------------------------------------------------------ category definitions (data keyed by interface and member only)
  W.define({
    id: 'robot', label: 'Robot service work', executorKind: 'robot',
    entries: [{ iface: 'ROB_SVC', member: 'replace_module' }, { iface: 'ROB_SVC', member: 'inspect_equipment' }, { iface: 'DCK_CTL', member: 'mission' }],
    verbs: { replace_module: 'Replace module', inspect_equipment: 'Inspect', mission: 'Exterior mission' },
    roles: { target: 'Target', replacement: 'Spare', route: 'Route' },
    name(ctx) {
      const t = ctx.inputs.find((i) => i.role === 'target' || i.role === 'route');
      // Note: equipment may declare a short generated workLabel (slots do); the registry label stays the long form.
      const te = t && t.ref ? O.equip.get(t.ref) : null, tt = te && te.workLabel ? te.workLabel : t && t.text;
      if (ctx.op.member === 'replace_module' && t) return 'Replace ' + tt + ' module';
      return (ctx.cat.verbs[ctx.op.member] || human(ctx.op.member)) + (t ? ' · ' + t.text : '');
    },
    // Note: mission orders run on the crawler named in the job run; other robot orders run on the called robot.
    executor(ctx) { const r = ctx.job && ctx.job.locals && (ctx.job.locals.crawler || ctx.job.locals.robot); return (r && r.ref) || ctx.op.device; },
    abort(ctx) { return { label: 'STOP control at the robot bay', control: ctx.executor ? (ctx.executor + '.stop_button') : null }; },
    phases: {
      'ROB_DRV.travel'(call, ctx) {
        const j = ctx.jobText || '';
        const m = /travel to (.+?)(?: · waiting at .*)?$/.exec(j.replace(/^OP-\d+ \S+ · /, ''));
        return { label: m ? 'Travelling to ' + m[1] : 'Travelling', kind: 'travelling' };
      },
    },
  });
  W.define({
    id: 'dock', label: 'Airlock and port sequences', executorKind: 'sequencer',
    entries: [{ iface: 'DCK_CTL', member: 'cycle' }],
    verbs: { cycle: 'Cycle' }, roles: { port: 'Port' },
    name: (ctx) => 'Cycle ' + ((ctx.inputs.find((i) => i.role === 'port') || {}).text || 'airlock'),
  });
  W.define({
    id: 'fabrication', label: 'Fabrication', executorKind: 'fabricator',
    entries: [{ iface: 'FAB_CTL', member: 'fabricate' }],
    verbs: { fabricate: 'Fabricate' }, roles: { job: 'Recipe', quantity: 'Quantity' },
    name: (ctx) => 'Fabricate ' + ((ctx.inputs.find((i) => i.role === 'job') || {}).text || 'item'),
    // Note: only the fabricator's own unit progress is a genuine measured quantity.
    progress(ctx) { const o = ctx.observe(ctx.executor, 'progress'); const q = ctx.op.args && ctx.op.args.quantity; return o.sample && o.known ? { fraction: plain(o.sample.v), unit: 'unit', of: q || null, label: 'Current unit', sampledAt: o.sample.t, quality: o.sample.quality, source: o.sample.src } : null; },
  });
  W.define({
    id: 'reception', label: 'Contact reception', executorKind: 'receiver',
    entries: [{ iface: 'COM_RX', member: 'receive' }],
    verbs: { receive: 'Receive' }, roles: { contact: 'Contact', destination: 'Destination' },
    name: () => 'Contact reception',
    // Note: C-015: the label is the derived reception phase (waiting, warming, pointing, receiving, partial, stored, failed); the figure stays the receiver's measured MB.
    progress(ctx) { const o = ctx.observe(ctx.executor, 'received'); const st = O.reception ? safe(() => O.reception.status(), null) : null; return o.sample && o.known ? { done: plain(o.sample.v), unit: 'MB', of: st && st.transfer ? Math.round(st.transfer.totalBytes / 1e5) / 10 : undefined, label: st ? st.label : 'Data received', sampledAt: o.sample.t, quality: o.sample.quality, source: o.sample.src } : null; },
  });
  W.define({
    id: 'transfer', label: 'Record copy', executorKind: 'transfer service',
    entries: [{ iface: 'REC_STORE', member: 'copy_record' }],
    verbs: { copy_record: 'Copy record' }, roles: { record: 'Record', destination: 'Destination' },
    name: (ctx) => 'Copy ' + ((ctx.inputs.find((i) => i.role === 'record') || {}).text || 'record'),
  });
  W.define({
    id: 'network', label: 'Network changes', executorKind: 'network node',
    entries: [{ iface: 'NET_CTL', member: 'reconnect' }],
    verbs: { reconnect: 'Reconnect uplink' }, roles: { via: 'Via' },
    name: (ctx) => 'Reconnect uplink · ' + (labelOf(ctx.op.device) || ctx.op.device),
  });
  W.define({
    id: 'observation', label: 'Science observation', executorKind: 'instrument',
    entries: [{ iface: 'SCI_OBS', member: 'observe' }],
    verbs: { observe: 'Observe' }, roles: { target: 'Target', duration: 'Integration', destination: 'Destination' },
    name: (ctx) => 'Observe ' + ((ctx.inputs.find((i) => i.role === 'target') || {}).text || 'target'),
    // Note: integration collected against the requested duration is a measured quantity of the instrument job.
    progress(ctx) {
      const got = ctx.observe(ctx.executor, 'job_integrated'), want = ctx.observe(ctx.executor, 'job_duration');
      if (!got.sample || !want.sample || !got.known || !want.known) return null;
      return { done: plain(got.sample.v), of: plain(want.sample.v), unit: 's', label: 'Integration collected', sampledAt: got.sample.t, quality: got.sample.quality, source: got.sample.src };
    },
    needs(ctx) {
      const out = [], vis = ctx.observe(ctx.executor, 'target_visible'), st = ctx.observe(ctx.executor, 'job_state');
      out.push({ id: 'target-visible', label: 'Target observable', state: vis.known ? (plain(vis.sample.v) ? 'met' : 'unmet') : 'unknown', obs: vis });
      out.push({ id: 'job-state', label: 'Instrument job', state: st.known ? (plain(st.sample.v) === 'integrating' ? 'met' : 'unmet') : 'unknown', obs: st, detail: st.known ? String(plain(st.sample.v)) : null });
      return out;
    },
  });

  // ------------------------------------------------------------ entry enumeration
  const NONE = Object.freeze({ reachable: false, sample: null, known: false });
  function inputsOf(o, cat) {
    const dev = O.equip.get(o.device), out = [];
    const codes = ifaceCodes(dev);
    let member = null;
    for (const c of codes) { member = safe(() => O.catalog.member(c, 1, o.member), null); if (member) break; }
    const names = member && member.params ? Object.keys(member.params) : Object.keys(o.args || {});
    for (const n of names) {
      if (!(n in (o.args || {}))) continue;
      const v = o.args[n];
      const ref = idOf(v);
      out.push({ role: n, label: (cat && cat.roles && cat.roles[n]) || human(n), value: O.isQty(v) ? O.qtyFormat(v) : typeof ref === 'object' ? JSON.stringify(ref) : ref, text: O.isQty(v) ? O.qtyFormat(v) : labelOf(ref), ref: typeof ref === 'string' ? ref : null });
    }
    return out;
  }
  const reachableFrom = (term, id) => !!(term && id && safe(() => { const t = O.term.get(term); return t && O.net.reachable(t.node, id); }, false));
  // Note: terminal scope: Ops-role consoles see every order; a programming terminal sees orders of its capability areas, its installed programs and controls that list it; other roles see none.
  function inScope(t, row, dev, ctrlRec) {
    if (!t) return true;
    if (t.role === 'ops' || t.role === 'altops') return true;
    if (t.role !== 'prog') return false;
    const caps = t.caps || [];
    if (dev && dev.subsystem && caps.includes(dev.subsystem)) return true;
    if (ctrlRec && (ctrlRec.programmingTerminals || []).includes(t.id)) return true;
    const held = safe(() => O.prog.list(t.id).some((p) => p.id === row.programId || p.id === row.bindingProgramId), false);
    return held;
  }

  function buildRow(o, rec, cat, term, runs, cache) {
    const dev = O.equip.get(o.device);
    const cr = o.origin && o.origin.run ? runs.get(o.origin.run) : null;
    const jr = rec && rec.run ? runs.get(rec.run) : null;
    const reqEv = rec && rec.ev ? safe(() => O.events.get(rec.ev), null) : null;
    const trigId = (cr && cr.origin && cr.origin.event) || (o.origin && o.origin.event) || null;
    const trig = trigId ? safe(() => O.events.get(trigId), null) : null;
    const controlId = controlOf(trig);
    const sub = subOf((cr && cr.origin && cr.origin.binding) || (o.origin && o.origin.binding) || null, trig);
    const ctrlRec = controlId ? safe(() => O.controls.record(controlId), null) : null;
    const inputs = inputsOf(o, cat);
    const ctx = { op: o, rec, cat, job: jr, caller: cr, inputs, term, executor: null, jobText: null };
    ctx.executor = cat && cat.executor ? cat.executor(ctx) : o.device;
    const exDev = O.equip.get(ctx.executor);
    ctx.observe = (id, field) => observe(term, id, field);
    const jobObs = ctx.observe(ctx.executor, 'job');
    ctx.jobText = jobObs.sample && typeof jobObs.sample.v === 'string' ? jobObs.sample.v : null;
    const locObs = ctx.observe(ctx.executor, 'location');
    const calls = childCalls(jr);
    const pend = pendingSteps(jr);
    const finished = O.op.finished(o);
    const children = calls.map((c) => ({ c, op: safe(() => O.op.get(c.op), null) }));
    const live = children.filter((x) => x.op ? !O.op.finished(x.op) : false);
    const cur = live.length ? live[live.length - 1] : null;
    const curPhase = cur ? phaseInfo(cur.c, cat, ctx) : null;
    const blockedChild = live.find((x) => x.op && x.op.flags && x.op.flags.blocked) || null;
    const lastNote = (x) => { const l = x && x.op && x.op.log && x.op.log.length ? x.op.log[x.op.log.length - 1].msg : null; return l; };
    const jobRunActive = !!(jr && (jr.status === 'running' || jr.status === 'waiting' || jr.status === 'queued'));
    // Note: derived state (never stored): terminal operation outcome first, then reported blockage, claim queue, active work.
    let state = 'unknown';
    if (o.status === 'failed' || o.status === 'rejected') state = 'failed';
    else if (o.status === 'done') state = 'completed';
    else if (blockedChild) state = 'blocked';
    else if (cur && curPhase.kind === 'queued') state = 'queued';
    else if (jr && jr.status === 'queued') state = 'queued';
    else if (o.status === 'accepted' || o.status === 'running' || o.status === 'requested') state = cat && !jr && !rec ? 'working' : 'working';
    const exReach = jobObs.reachable || locObs.reachable;
    let phase = curPhase ? curPhase.label : (state === 'working' ? (jr ? 'Between steps' : 'Working') : null);
    let phaseKind = curPhase ? curPhase.kind : null;
    let cause = null, causeSource = null, atBoundary = null;
    if (blockedChild) {
      const note = lastNote(blockedChild) || '';
      const m = /waiting at (\S+?): (.*)$/.exec(note);
      atBoundary = m ? m[1] : null;
      cause = m ? m[2] : note || 'Reported blocked';
      causeSource = blockedChild.c.key + ' ' + blockedChild.c.op;
      phase = 'Blocked' + (atBoundary ? ' at ' + (labelOf(atBoundary) || atBoundary) : '');
      phaseKind = 'blocked';
    } else if (o.status === 'failed' || o.status === 'rejected') {
      // Note: G21.5: a failed order keeps the boundary and cause its travel waited at (flags.blockedAt from the robot service).
      const fb = o.flags && o.flags.blockedAt ? { op: o, c: { key: o.member, op: o.id } } : children.find((x) => x.op && x.op.flags && x.op.flags.blockedAt);
      if (fb) { atBoundary = fb.op.flags.blockedAt.at; cause = fb.op.flags.blockedAt.why || null; causeSource = fb.c.key + ' ' + fb.c.op; }
    } else if (curPhase && curPhase.kind === 'travelling' && cur.op) {
      // Note: a robot standing at a door with no block flag is waiting for the passage or airlock cycle the child operation requested.
      const note = lastNote(cur) || '';
      const m = /requesting passage at (\S+)/.exec(note);
      if (m) {
        const b = safe(() => O.atmo.boundary(m[1]), null);
        phaseKind = b && b.cycling ? 'airlock' : 'travelling';
        phase = 'Waiting for passage at ' + (labelOf(m[1]) || m[1]) + (b && b.cycling ? ' · airlock cycling' : '');
        atBoundary = m[1];
      }
    }
    const to = callerTimeout(cr);
    // Note: caller timed out while the order is still active: caller and executor stay independent (G3).
    const callerTimedOut = !!(to.timedOut && !finished);
    const returning = finished && o.status === 'done' && jobRunActive && cur;
    if (returning) { phase = curPhase.label; phaseKind = 'returning'; }
    const createdAt = Number.isFinite(rec && rec.t) ? rec.t : o.created;
    const endAt = finished ? o.updated : O.clock.t;
    const prog = cat && cat.progress ? safe(() => cat.progress(ctx), null) : null;
    // Note: no percentage unless the category reports a measured quantity; stage counts are not durations.
    const estimate = cat && cat.estimate ? safe(() => cat.estimate(ctx), null) : null;
    const timeline = [];
    for (const x of children) {
      const pi = phaseInfo(x.c, cat, ctx);
      let st = 'completed';
      if (!x.op) st = /failed|rejected/.test(String(findTraceDetail(jr, x.c.op))) ? 'failed' : 'completed';
      else if (!O.op.finished(x.op)) st = x.op.flags && x.op.flags.blocked ? 'blocked' : 'current';
      else if (O.op.failed(x.op)) st = 'failed';
      timeline.push({ step: x.c.step, key: x.c.key, label: pi.label, kind: pi.kind, state: st, op: x.c.op, args: x.c.argsText, error: x.op && x.op.error ? x.op.error.code : null });
    }
    for (const p of pend) { const pi = phaseInfo(p, cat, ctx); timeline.push({ step: p.step, key: p.key, label: pi.label, kind: pi.kind, state: 'pending', op: null }); }
    const needs = cat && cat.needs ? safe(() => cat.needs(ctx), []) || [] : [];
    const conditions = needs.map((n) => ({ id: n.id, label: n.label, state: n.state, detail: n.detail || null, source: n.obs && n.obs.sample ? n.obs.sample.src : null, sampledAt: n.obs && n.obs.sample ? n.obs.sample.t : null, quality: n.obs && n.obs.sample ? n.obs.sample.quality : 'none' }));
    if (blockedChild) conditions.push({ id: 'reported-block', label: 'Passage / dependency', state: 'unmet', detail: cause, source: causeSource, sampledAt: blockedChild.op.updated, quality: 'good', boundary: atBoundary });
    const startControl = controlId ? { id: controlId, label: ctrlRec && ctrlRec.label || labelOf(controlId), where: safe(() => (O.consoles.controlRecord(controlId) || {}).where, null) || null, terminals: ctrlRec && ctrlRec.programmingTerminals || [], event: trig ? trig.event : null } : null;
    const stale = !exReach && !finished;
    const row = {
      kind: 'order', terminal: term || null,
      operationId: o.id, parentOperationId: null, jobIds: [rec && rec.run, ...calls.map((c) => c.op)].filter(Boolean),
      eventId: trig ? trig.id : null, requestEventId: rec ? rec.ev : null, runId: cr ? cr.id : (o.origin && o.origin.run) || null, jobRunId: jr ? jr.id : null,
      programId: cr ? cr.program : (o.origin && o.origin.program) || null, revision: cr ? cr.rev : (o.origin && o.origin.rev) || null,
      bindingId: sub ? sub.id : null, bindingProgramId: sub ? sub.program || null : null, bindingRevision: cr && cr.origin && cr.origin.rev !== undefined ? cr.origin.rev : (sub && sub.rev !== undefined ? sub.rev : null),
      controlId: controlId || null, startControl,
      category: cat ? cat.id : null, categoryLabel: cat ? cat.label : null,
      label: cat && cat.name ? safe(() => cat.name(ctx), null) || human(o.member) : human(o.member),
      member: o.member, inputs,
      executorId: ctx.executor || null, executorKind: cat ? cat.executorKind : null, executorLabel: exDev ? exDev.label : ctx.executor,
      location: locObs.known ? { text: plain(locObs.sample.v), sampledAt: locObs.sample.t, quality: locObs.sample.quality, source: locObs.sample.src, current: locObs.reachable } : null,
      state, phase, phaseKind, cause, causeSource, boundary: atBoundary, conditions,
      stale, staleReason: stale ? 'Executor not reachable from this terminal' + (locObs.known ? ' · last sample' : '') : null,
      progress: prog, estimatedRemainingSeconds: estimate && Number.isFinite(estimate.seconds) ? estimate.seconds : null,
      timeline,
      createdAt, updatedAt: o.updated, elapsedSeconds: Number.isFinite(createdAt) ? Math.max(0, endAt - createdAt) : null,
      operationStatus: o.status, sampledAt: O.clock.t, sampleQuality: locObs.known ? locObs.sample.quality : 'none',
      errorCode: o.error ? o.error.code : null, errorDetail: o.error ? o.error.detail : null, result: finished && o.status === 'done' ? o.result : null,
      resultRefs: [o.id].concat(o.error && o.error.diag ? [o.error.diag] : []),
      callerStatus: cr ? cr.status : null, callerRunning: !!(cr && (cr.status === 'running' || cr.status === 'waiting')), callerTimedOut,
      callerTimeoutSeconds: to.wait ? to.wait.seconds : null, callerDeadline: to.wait ? to.wait.deadline : null, callerTimeoutDetail: to.detail,
      callerStep: cr && cr.step !== undefined ? cr.step : null,
      jobWait: jr && jr.wait ? { step: jr.wait.step, text: jr.wait.text, since: jr.wait.since } : null,
      jobRunStatus: jr ? jr.status : null, returning: !!returning,
      abort: cat && cat.abort ? safe(() => cat.abort(ctx), null) : null,
      requestEventStatus: reqEv ? reqEv.status : null,
    };
    cache.rowCtx.set(o.id, ctx);
    return row;
  }
  function findTraceDetail(jr, opId) {
    const x = jr && (jr.trace || []).find((e) => e.op && (e.op.id || e.op) === opId);
    return x ? x.detail : '';
  }

  // ------------------------------------------------------------ orders without a reported work order (event/run outcome only)
  // Note: a control event accepted by a binding whose run created no entry operation shows its real event/run outcome and receiving subscription, never an invented job.
  function runRows(term, runs, ordersByRun, evs) {
    const out = [];
    const orderRuns = new Set([...ordersByRun.keys()]);
    for (const ev of evs) {
      const controlId = controlOf(ev);
      if (!controlId) continue;
      const delivered = (ev.delivered || []);
      const rejected = ev.status !== 'delivered' || !delivered.length;
      const dlv = delivered[0] || null;
      const run = dlv && dlv.result ? runs.get(dlv.result) : null;
      if (run && orderRuns.has(run.id)) continue;
      const busy = delivered.find((d) => d.error && (/busy/i.test(String(d.result || '')) || d.error === 'R-RUN-0006'));
      const ctrlRec = safe(() => O.controls.record(controlId), null);
      // Note: only the control's primary input event reports a missing receiver; a bare release is not a request.
      if (ev.status === 'no-receiver' && ctrlRec && ctrlRec.events && ctrlRec.events[0] !== ev.event) continue;
      let state = 'unknown', statusLabel = 'Unknown';
      let cause = null;
      if (rejected || busy) {
        state = 'rejected';
        const exRun = busy && /([A-Z]+-\d+)/.exec(String(busy.result || ''));
        const exOrder = exRun ? ordersByRun.get(exRun[1]) || null : null;
        cause = busy ? (exOrder || (exRun && exRun[1]) || 'existing run') : (delivered.find((d) => d.error) ? delivered.find((d) => d.error).error + ' ' + (delivered.find((d) => d.error).result || '') : ev.reason || ev.status || 'no installed binding receives the event');
        // Note: a busy press is not a refusal reason; the label names the existing job (G3).
        statusLabel = busy ? 'Already running' : 'Not started';
      } else if (run && (run.status === 'running' || run.status === 'waiting' || run.status === 'queued')) { state = 'requested'; statusLabel = 'Request accepted'; }
      else if (run && run.status === 'done') { state = 'completed'; statusLabel = 'Run completed'; }
      else if (run && (run.status === 'failed' || run.status === 'stopped')) { state = 'failed'; statusLabel = 'Run ' + run.status; cause = run.diag && typeof run.diag === 'object' ? run.diag.code + (run.diag.detail ? ' · ' + run.diag.detail : '') : String(run.diag || ''); }
      const exId = busy && /([A-Z]+-\d+)/.exec(String(busy.result || ''));
      const existing = exId ? runs.get(exId[1]) || null : null;
      out.push({
        kind: 'event', operationId: null, eventId: ev.id, runId: run ? run.id : null, programId: run ? run.program : dlv ? dlv.program || null : null, revision: run ? run.rev : dlv ? dlv.rev : null,
        bindingId: dlv ? dlv.sub || null : null, bindingProgramId: dlv ? dlv.program || null : null, bindingRevision: dlv && dlv.rev !== undefined ? dlv.rev : null, controlId,
        startControl: { id: controlId, label: ctrlRec && ctrlRec.label || controlId, where: safe(() => (O.consoles.controlRecord(controlId) || {}).where, null) || null, terminals: ctrlRec && ctrlRec.programmingTerminals || [], event: ev.event },
        category: null, label: (ctrlRec && ctrlRec.label) || controlId, inputs: [], executorId: null, executorKind: null, location: null,
        state, statusLabel, baseLabel: statusLabel, phase: null, cause, existingRunId: existing ? existing.id : null, existingOperationId: existing ? (ordersByRun.get(existing.id) || null) : null, busy: !!busy,
        conditions: [], timeline: [], createdAt: ev.t, updatedAt: ev.t, elapsedSeconds: Math.max(0, O.clock.t - ev.t), operationStatus: null, sampledAt: O.clock.t, sampleQuality: 'good',
        errorCode: null, errorDetail: cause, resultRefs: [ev.id], callerStatus: run ? run.status : null, callerRunning: !!(run && (run.status === 'running' || run.status === 'waiting')), stale: false, progress: null, estimatedRemainingSeconds: null,
      });
    }
    return out;
  }

  // Note: G21.5 row wording: the blocking equipment by name and id, then the cause class (no supply, blocked drive, interlock, not opened).
  const whereText = (id) => { const l = labelOf(id); return (l && l !== id ? String(l).replace(/\s*\(.*\)$/, '') + ' ' : '') + '(' + id + ')'; };
  const causeClass = (c) => { c = String(c || ''); return /no supply/.test(c) ? 'no supply' : /blocked|jammed|stalled/.test(c) ? 'blocked drive' : /interlock/.test(c) ? 'interlock' : /did not open|not cycled|opens only/.test(c) ? 'not opened' : c || 'reported dependency'; };
  const STATUS = { requested: 'Request accepted', queued: 'Queued', working: 'Working', blocked: 'Blocked', completed: 'Completed', failed: 'Failed', unknown: 'Unknown', rejected: 'Not started' };
  function statusLabel(r) {
    if (r.kind === 'event') return (r.baseLabel || r.statusLabel) + (r.cause ? ' — ' + r.cause : '');
    const ex = r.executorLabel ? ' — ' + r.executorLabel : '';
    if (r.state === 'completed') {
      const chk = (r.timeline || []).find((x) => x.kind === 'check' && x.state === 'completed' && x.key !== 'ROB_DRV.report');
      return 'Completed at ' + O.clock.fmt(r.updatedAt) + (chk ? ' · ' + (chk.key === 'ROB_DRV.check_link' ? 'Link check' : chk.label.replace(/^Checking/, 'Check')) + ' passed' : '') + (r.returning ? ' · ' + (r.executorKind || 'executor') + ' returning' : '');
    }
    if (r.state === 'failed' && r.boundary && r.cause) return 'Failed · waiting at ' + whereText(r.boundary) + ' \u2014 ' + causeClass(r.cause);
    if (r.state === 'failed') return 'Failed — ' + (r.errorCode || 'error') + (r.errorDetail ? ' · ' + r.errorDetail : '');
    if (r.callerTimedOut) return 'Caller timed out · ' + (r.state === 'blocked' ? 'Blocked' : (r.phase || 'work continues')) + ex;
    if (r.state === 'blocked' && r.boundary) return 'Blocked · waiting at ' + whereText(r.boundary) + ' \u2014 ' + causeClass(r.cause);
    if (r.state === 'blocked') return 'Blocked — ' + (r.cause || 'reported dependency');
    if (r.state === 'queued') return 'Queued' + ex;
    if (r.stale && r.state !== 'unknown') return (r.phase || STATUS[r.state]) + ' · Unknown — last sample';
    return r.phase || STATUS[r.state] || 'Unknown';
  }

  // ------------------------------------------------------------ public views
  // Note: a failed order is unresolved until a later order of the same category and primary input completes; unresolved failures and blocked work sort first.
  function groupRows(rows) {
    for (const r of rows) {
      if (r.kind === 'event') { r.group = r.state === 'rejected' || r.state === 'failed' ? 'attention' : r.state === 'requested' ? 'current' : 'recent'; continue; }
      const key = r.inputs && r.inputs[0] ? r.inputs[0].ref : null;
      const resolved = r.state === 'failed' && rows.some((x) => x.kind === 'order' && x.state === 'completed' && x.category === r.category && (x.createdAt || 0) > (r.createdAt || 0) && (x.inputs && x.inputs[0] ? x.inputs[0].ref : null) === key);
      r.group = r.state === 'blocked' || (r.state === 'failed' && !resolved) ? 'attention' : ['requested', 'queued', 'working', 'unknown'].includes(r.state) ? 'current' : 'recent';
    }
  }
  const GRANK = { attention: 0, current: 1, recent: 2 };
  W.list = (opts) => {
    opts = opts || {};
    const term = opts.terminal ? O.term.get(opts.terminal) : null;
    // Note: runs are fetched by id on demand and cached for this call; the full run list is never copied.
    const runCache = new Map();
    const runs = { get: (id) => { if (!id) return null; if (!runCache.has(id)) runCache.set(id, safe(() => O.runs.get(id), null)); return runCache.get(id); } };
    const entry = entryState();
    const cache = { rowCtx: new Map() };
    const rows = [], ordersByRun = new Map();
    const seen = new Set();
    for (const o of O.op.list((x) => !x.lite)) {
      const cat = catFor(o);
      const rec = entry[o.id] || null;
      if (!cat && !rec) continue;
      if (!rec && !(cat && o.keep)) continue;
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      const row = buildRow(o, rec, cat, opts.terminal || null, runs, cache);
      const dev = O.equip.get(o.device);
      const ctrlRec = row.controlId ? safe(() => O.controls.record(row.controlId), null) : null;
      if (!inScope(term, row, dev, ctrlRec)) continue;
      row.statusLabel = statusLabel(row);
      rows.push(row);
      if (row.runId) ordersByRun.set(row.runId, o.id);
    }
    if (opts.events !== false) {
      const evs = safe(() => O.events.history({ limit: 120 }), []) || [];
      for (const r of runRows(term, runs, ordersByRun, evs)) {
        const ctrlRec = safe(() => O.controls.record(r.controlId), null);
        if (term && !(term.role === 'ops' || term.role === 'altops') && !(ctrlRec && (ctrlRec.programmingTerminals || []).includes(term.id))) continue;
        r.statusLabel = statusLabel(r);
        r.terminal = opts.terminal || null;
        rows.push(r);
      }
    }
    groupRows(rows);
    const fuEvs = safe(() => O.events.history({ limit: 400 }), []) || [];
    for (const r of rows) if (r.kind === 'order' && (r.state === 'completed' || r.state === 'failed' || r.returning) && r.group !== 'attention') { r.followUps = followUpsOf(r, rows, runs, fuEvs); r.conditions = r.conditions.concat(registeredConditions(r)); }
    // Note: breaker-control event rows carry the supply guidance too (no order exists for a bare breaker press).
    for (const r of rows) if (r.kind === 'event') r.conditions = r.conditions.concat(registeredConditions(r)); else if (r.kind === 'order' && (r.group === 'attention' || (keepsCause(r) && r.boundary))) r.conditions = withGuidance(r);
    for (const r of rows) if (r.kind === 'order' && keepsCause(r)) r.next = nextOf(r);
    rows.sort((a, b) => GRANK[a.group] - GRANK[b.group] || (b.createdAt || 0) - (a.createdAt || 0));
    let recent = 0;
    const lim = opts.recent === undefined ? 10 : opts.recent;
    return rows.filter((r) => r.group !== 'recent' || ++recent <= lim);
  };
  W.get = (id, opts) => {
    if (id && typeof id === 'object') { opts = id; id = opts.id; }
    return W.list(Object.assign({ recent: 200 }, opts || {})).find((r) => r.operationId === id || r.eventId === id || r.runId === id || r.jobRunId === id) || null;
  };
  // Note: join helpers use event ancestry only: press event -> binding -> run -> order; never the globally newest job.
  W.byControl = (controlId, opts) => W.list(Object.assign({ recent: 200 }, opts || {})).filter((r) => r.controlId === controlId);
  W.byEvent = (eventId, opts) => W.list(Object.assign({ recent: 200 }, opts || {})).filter((r) => r.eventId === eventId);
  W.statusLabel = statusLabel;
  // Note: blocked and failed rows keep their cause conditions (G21.5); the supply chain replaces the bare reported-block row when it resolves.
  const keepsCause = (r) => r.state === 'blocked' || r.state === 'failed';
  function withGuidance(r) {
    // Note: chain order is dependents first: the door's supply above the breaker it relies on.
    const CHAIN = ['boundary-supply', 'supply-breaker'];
    const extra = registeredConditions(r, CHAIN).sort((x, y) => CHAIN.indexOf(x.id) - CHAIN.indexOf(y.id));
    const base = extra.length && r.boundary ? r.conditions.filter((c) => c.id !== 'reported-block') : r.conditions;
    return base.concat(extra.filter((c) => !base.some((b) => b.id === c.id)));
  }
  // Note: errors caused by the request's own arguments (spare named in the binding); the remedy is a binding change on the Ops tablet (E-044).
  const ARG_ERRORS = ['E-STO-0301', 'E-STO-0303', 'E-ROB-0201', 'E-ROB-0202'];
  const progKind = (id) => { const p = safe(() => O.prog.get(id), null); return p ? p.kind : null; };
  const pressText = (id) => { const c = safe(() => O.controls.get(id), null); const l = c && c.legendLines ? c.legendLines : null; return l ? l.join(' / ') : (c && c.label) || id; };
  // Note: one Next line from the deepest unmet condition (conditions are ordered dependents first); a binding change is made on the Ops tablet, a program change at a programming terminal.
  function nextOf(r) {
    const again = r.startControl ? ', then press ' + pressText(r.startControl.id) + ' again' : '';
    const deep = (r.conditions || []).filter((c) => c.state !== 'met').slice(-1)[0] || null;
    if (deep && deep.retrip) return { text: 'No ordinary remedy: ' + deep.label.replace(/^Supply breaker closed \u2014 /, '') + ' retrips on close (' + deep.retrip.code + '): leave it open and read the conductor fault (POWER manual, breaker retrips on close)', control: null, error: deep.retrip.code, none: true };
    if (deep && deep.control) {
      const ctl = safe(() => O.controls.get(deep.control.id), null);
      const dev = String(deep.control.id).replace(/\.[a-z_]+$/i, '');
      const panel = safe(() => O.term.list('panel').find((t) => t.device === dev), null);
      const lines = ctl && ctl.legendLines ? ctl.legendLines : [];
      const verb = (lines.find((x) => !String(labelOf(dev) || '').toLowerCase().includes(String(x).trim().toLowerCase())) || lines[lines.length - 1] || deep.control.label).replace(/\s+[IO]$/, '').trim();
      const where = panel ? ' \u00b7 ' + panel.room + ' (' + panel.id + ')' : (deep.control.where ? ' \u00b7 ' + deep.control.where : '');
      return { text: 'press ' + verb + ' on ' + (labelOf(dev) || dev) + where + again, control: deep.control.id, panel: panel ? panel.id : null, then: r.startControl ? r.startControl.id : null };
    }
    if (r.state === 'failed' && ARG_ERRORS.includes(r.errorCode) && r.bindingProgramId) {
      // Note: E-047/E-048: only bindings are changed on the Ops tablet; an automatic program is changed at the first programming terminal that lists it.
      const host = safe(() => O.term.list('prog').find((t) => O.prog.list(t.id).some((p) => p.id === r.bindingProgramId)), null);
      if (host && progKind(r.bindingProgramId) !== 'binding') return { text: 'change ' + r.bindingProgramId + ' at ' + host.label + ' \u00b7 ' + host.room + ' (' + host.id + ')' + again, program: r.bindingProgramId, terminal: host.id, control: null, then: r.startControl ? r.startControl.id : null };
      const at = r.startControl ? ' (aim at ' + pressText(r.startControl.id) + (r.startControl.where ? ' \u00b7 ' + r.startControl.where : '') + ')' : '';
      return { text: 'change ' + r.bindingProgramId + ' on the Ops tablet' + at + again, binding: r.bindingProgramId, control: null, then: r.startControl ? r.startControl.id : null };
    }
    if (deep) return { text: 'No ordinary remedy: ' + deep.label + (deep.detail ? ' \u2014 ' + deep.detail : ''), control: null, none: true };
    return { text: 'No ordinary remedy: ' + (r.errorCode ? r.errorCode + (r.errorDetail ? ' \u00b7 ' + r.errorDetail : '') : (r.cause || 'cause not reported')), control: null, none: true };
  }
  // Note: guidance for one blocking equipment at one terminal: the same conditions and Next line a blocked row shows (checks loop it over every route boundary).
  W.boundaryGuidance = (target, term) => {
    const r = { kind: 'order', terminal: term || null, state: 'blocked', boundary: target, executorId: null, conditions: [], startControl: null };
    r.conditions = withGuidance(r);
    r.next = nextOf(r);
    return { target, conditions: r.conditions, next: r.next };
  };
  function registeredConditions(row, only) {
    const out = [];
    for (const c of CONDS) { if ((!only || [].concat(only).includes(c.id)) && safe(() => c.applies(row), false)) { const v = safe(() => c.evaluate(row), null); if (v) out.push(Object.assign({ id: c.id }, v)); } }
    return out;
  }

  const slotController = (ref) => safe(() => { const sl = O.services.SLOTS[ref]; return sl && sl.controller ? sl.controller : null; }, null);
  // ------------------------------------------------------------ I2: dependency-derived conditions and actions for one order
  // Note: facts come from the order's own result relationships: completion events and the runs/orders they started (installed subscriptions), registered conditions, and reported blockers.
  function followUpsOf(row, rows, runsArr, evs) {
    const exec = row.executorId, orderId = row.operationId;
    const done = evs.filter((e) => e.source && exec && (e.source === exec || e.source.startsWith(exec + '.')) && (e.event === 'DONE' || e.event === 'FAILED') && ((e.payload && (e.payload.op === orderId || e.payload.job === orderId)) || (e.origin && e.origin.op === orderId)));
    const started = [];
    for (const e of done) for (const d of e.delivered || []) {
      const r = d.result ? runsArr.get(d.result) : null;
      const child = rows.find((x) => x.runId === d.result);
      started.push({ event: e.id, outcome: e.event, program: d.program || null, runId: d.result || null, runStatus: r ? r.status : null, error: d.error || null, orderId: child ? child.operationId : null });
    }
    // Note: installed subscriptions that will react to this order's completion but have not fired yet.
    const waiting = !done.length && exec ? safe(() => O.events.subscribers(exec, 'DONE').filter((s) => s.kind !== 'native' && s.program).map((s) => ({ program: s.program, entry: s.entry || null, sub: s.id })), []) : [];
    return { started, waiting };
  }
  // Note: a replaced connection slot declares the controller it serves; that controller's path status is an independent observation, not implied by the replacement result.
  W.addCondition({
    id: 'connection-controller',
    applies: (row) => !!(row.terminal && (row.inputs || []).some((i) => i.ref && slotController(i.ref))),
    evaluate(row) {
      const inp = row.inputs.find((i) => i.ref && slotController(i.ref)), ctl = slotController(inp.ref);
      const ob = observe(row.terminal, ctl, 'link_status');
      const v = ob.known ? String(plain(ob.sample.v)) : null;
      return { label: 'Controller reachable — ' + (labelOf(ctl) || ctl), state: !ob.known ? 'unknown' : (v === 'up' ? 'met' : 'unmet'), detail: ob.known ? 'link_status ' + v + (ob.reachable ? '' : ' (last sample)') : 'no current path to the controller from this terminal', source: ob.sample ? ob.sample.src : null, sampledAt: ob.sample ? ob.sample.t : null, quality: ob.sample ? ob.sample.quality : 'none' };
    },
  });
  // Note: supply guidance from registered dependencies: a breaker control row, or an order on equipment whose supply circuit has a feeder breaker, names that breaker, its live state, what it supplies and its CLOSE control.
  // Note: G21.5: the supply asked about is the blocking equipment's (door, hatch, gate), else the executor's.
  const supplyTarget = (row) => row.boundary || row.executorId || null;
  const supplyOf = (row) => safe(() => {
    let breaker = null, circuits = [];
    if (row.kind === 'event') {
      const b = String(row.controlId || '').replace(/\.[a-z_]+$/i, '');
      if (!b || !O.power.breaker(b)) return null;
      breaker = b;
      circuits = O.deps.edges().filter((e) => e.via === 'feeder breaker' && e.to === b).map((e) => e.from);
    } else if (supplyTarget(row)) {
      const sp = O.deps.supplyOf(supplyTarget(row));
      if (!sp) return null;
      const st = (b) => safe(() => O.power.breaker(b.id).state, null);
      const bk = sp.breakers.find((b) => st(b) && st(b) !== 'closed') || sp.breakers[0];
      breaker = bk.id; circuits = bk.circuits.slice();
    } else return null;
    const supplies = [];
    for (const c of circuits) for (const d of O.deps.dependents(c)) if (!supplies.includes(d.from)) supplies.push(d.from);
    return { breaker, supplies };
  }, null);
  // Note: the re-trip diagnostic of a breaker when it is the cause of its latest trip (trip unit raises it at the instant of the trip).
  const retripOf = (b) => safe(() => {
    const br = O.power.breaker(b);
    const d = O.diag.log((x) => x.code === 'E-PWR-0102' && x.device === b).slice(-1)[0];
    return br && d && Number.isFinite(br.lastTrip) && d.t >= br.lastTrip ? { code: d.code, diag: d.id, title: d.title, t: d.t } : null;
  }, null);
  W.addCondition({
    id: 'supply-breaker',
    applies: (row) => !!row.terminal && (row.kind === 'event' ? /^power\.cb\./.test(row.controlId || '') : supplyTarget(row) && ['failed', 'blocked'].includes(row.state)) && !!supplyOf(row),
    evaluate(row) {
      const sp = supplyOf(row), ob = observe(row.terminal, sp.breaker, 'state');
      const v = ob.known ? String(plain(ob.sample.v)) : null;
      const rec = safe(() => O.consoles.controlRecord(sp.breaker + '.close_button'), null);
      const names = sp.supplies.slice(0, 4).map((d) => labelOf(d) || d), more = sp.supplies.length - names.length;
      const state = !ob.known ? 'unknown' : v === 'closed' ? 'met' : 'unmet';
      // Note: G21.5: a breaker whose last trip is a re-trip on close (E-PWR-0102) has a persisting fault; CLOSE is no remedy.
      const retrip = state !== 'met' ? retripOf(sp.breaker) : null;
      if (retrip) return { label: 'Supply breaker closed \u2014 ' + (labelOf(sp.breaker) || sp.breaker), state: 'unmet', detail: sp.breaker + ' ' + v + ' \u00b7 retrips on close \u2014 ' + retrip.code + ' (' + retrip.title + ')', supplies: sp.supplies.slice(), control: null, retrip, source: ob.sample ? ob.sample.src : null, sampledAt: ob.sample ? ob.sample.t : null, quality: ob.sample ? ob.sample.quality : 'none' };
      const detail = ob.known
        ? sp.breaker + ' ' + v + (ob.reachable ? '' : ' (last sample)') + (state === 'unmet' ? ' · supplies ' + names.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + (rec ? ' · close with ' + rec.label + (rec.where ? ' at ' + rec.where : '') : '') : '')
        : 'no current path to ' + sp.breaker + ' from this terminal' + (rec ? ' · if open, close with ' + rec.label + (rec.where ? ' at ' + rec.where : '') : '');
      return { label: 'Supply breaker closed — ' + (labelOf(sp.breaker) || sp.breaker), state, detail, supplies: sp.supplies.slice(), control: state !== 'met' && rec ? { id: rec.id, label: rec.label, where: rec.where || null } : null, source: ob.sample ? ob.sample.src : null, sampledAt: ob.sample ? ob.sample.t : null, quality: ob.sample ? ob.sample.quality : 'none' };
    },
  });
  // Note: G21.5: the blocking equipment itself has supply (parts fed by their circuits); listed above the breaker it relies on.
  W.addCondition({
    id: 'boundary-supply',
    applies: (row) => !!row.terminal && row.kind === 'order' && !!row.boundary && ['failed', 'blocked'].includes(row.state) && !!safe(() => O.deps.supplyOf(row.boundary), null),
    evaluate(row) {
      const sp = O.deps.supplyOf(row.boundary);
      const st = (b) => safe(() => O.power.breaker(b.id).state, null);
      const off = sp.breakers.filter((b) => st(b) !== 'closed');
      const b = safe(() => O.atmo.boundary(row.boundary), null);
      const powered = b && b.powered !== undefined ? b.powered !== false : !off.length;
      const what = sp.parts.length ? row.boundary + ' parts fed by ' : row.boundary + ' fed by ';
      return { label: 'Door has supply \u2014 ' + (labelOf(row.boundary) || row.boundary), state: powered ? 'met' : 'unmet', detail: what + sp.circuits.join(', '), parts: sp.parts.slice(), circuits: sp.circuits.slice(), source: row.boundary, sampledAt: O.clock.t, quality: 'good' };
    },
  });
  W.followUps = (orderId, opts) => {
    opts = opts || {};
    const rows = W.list(Object.assign({ recent: 200 }, opts));
    const row = rows.find((r) => r.operationId === orderId);
    if (!row) return null;
    const fu = row.followUps || followUpsOf(row, rows, { get: (id) => safe(() => O.runs.get(id), null) }, safe(() => O.events.history({ limit: 400 }), []) || []);
    const conds = [];
    for (const c of CONDS) { if (safe(() => c.applies(row), false)) { const v = safe(() => c.evaluate(row), null); if (v) conds.push(Object.assign({ id: c.id }, v)); } }
    return { order: orderId, completed: row.state === 'completed', started: fu.started, waiting: fu.waiting, conditions: row.followUps ? row.conditions : row.conditions.concat(conds), actions: row.startControl ? [{ kind: 'control', id: row.startControl.id, label: row.startControl.label, where: row.startControl.where }] : [] };
  };
})();
} catch (e) { __halcyonFileError("87w-ops-work.js", e); } }
