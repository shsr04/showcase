'use strict';
/* ==== 95a-ops-tablet.js ==== */
window.__halcyonFile = "95a-ops-tablet.js";
{ try {
// Note: handheld Ops tablet model (C-034, G19, H16, E-044): acts at the aimed control only; binding edits run under a registry-resolved programming terminal (no new authority).
(() => {
  const OPS = H.ops;
  if (!OPS || !OPS.controls || !OPS.panelControls) { H.error('95a-ops-tablet: ops core or panel controls missing'); return; }
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const PC = OPS.panelControls;
  const localOp = PC.operate;
  // Note: the cover is main-thread state of the replica (the plate reads it directly), so the mirrored view of it is not used.
  const coverOpen = PC.guardOpen;
  let compOf = OPS.atmo && OPS.atmo.compartmentAt ? OPS.atmo.compartmentAt : null;
  const T = {};

  // ------------------------------------------------------------ listing (registry only; no control id or label is named here)
  const roomOf = (st) => {
    const t = st && st.anchor ? OPS.term.get(st.anchor) : null;
    if (t && t.room) return { room: t.room, area: t.area || null };
    const f = st && st.anchor && OPS.stations && OPS.stations.list ? (safe(() => OPS.stations.list(), []) || []).find((q) => q.id === st.anchor) : null;
    return f ? { room: f.label || f.compartment || null, area: null } : { room: null, area: null };
  };
  // Note: entries come from the equipment registry (OPS.controls); the panel layer only adds station, legend and plate facts.
  T.entries = () => {
    const stations = new Map(PC.stations().map((s) => [s.id, s]));
    const plate = new Map(PC.list().map((c) => [c.id, c]));
    const out = [];
    for (const d of OPS.controls.list()) {
      const p = plate.get(d.id);
      if (p && p.foreign) continue;
      const st = d.station ? stations.get(d.station) || null : null;
      const r = st ? roomOf(st) : { room: null, area: (d.location && d.location.area) || null };
      const legendLines = Array.isArray(d.legendLines) ? d.legendLines.slice() : d.legend ? String(d.legend).split(' · ') : [];
      out.push({
        id: d.id, label: d.label || d.id, kind: d.kind, legend: d.legend || '', legendLines, guard: !!d.guard, values: d.kind === 'selector' ? (d.values || []).slice() : null,
        station: d.station || null, stationLabel: st ? st.label : (d.location && d.location.room) || null, room: r.room, area: r.area || (d.location && d.location.area) || null,
        subsystem: d.subsystem || null, host: d.host || null, onPlate: !!p && !!d.station,
      });
    }
    return out;
  };
  // Note: groups by room then station; rows keep registry order within a station; `keep(entry)` filters (near me, search).
  T.groups = (entries, keep) => {
    const g = new Map();
    for (const e of entries) {
      if (keep && !keep(e)) continue;
      const k = e.station || '~' + (e.stationLabel || e.area || 'other');
      if (!g.has(k)) g.set(k, { station: e.station, label: e.stationLabel || e.area || 'Other controls', room: e.room || e.area || null, rows: [] });
      g.get(k).rows.push(e);
    }
    return [...g.values()].sort((a, b) => String(a.room || '~').localeCompare(String(b.room || '~')) || String(a.label).localeCompare(String(b.label)));
  };

  // ------------------------------------------------------------ local reach: the plate's own physical reach, plus the same compartment
  T.stationRecords = () => PC.stations();
  T.compartmentAt = (p) => { if (!compOf && OPS.atmo && OPS.atmo.compartmentAt) compOf = OPS.atmo.compartmentAt; return compOf ? safe(() => compOf(p), null) : null; };
  T.reachLocal = (eye, stationId, rec) => {
    const st = rec || (T.stationRecords().find((s) => s.id === stationId) || null);
    if (!eye) return { ok: false, check: 'position', reason: 'your position is unknown' };
    if (!st || !st.pos) return { ok: false, check: 'placed', reason: 'this panel is not installed in the ship yet' };
    if (!PC.reachDist(eye, st)) return { ok: false, check: 'distance', reason: 'too far from the panel' };
    if (!PC.reachSide(eye, st, st.pos)) return { ok: false, check: 'side', reason: 'you are behind the panel' };
    // Note: the compartment of the plate is read just in front of it, so a wall between you and the plate counts.
    const front = [st.pos[0] + st.normal[0] * 0.5, st.pos[1] + st.normal[1] * 0.5, st.pos[2] + st.normal[2] * 0.5];
    const a = T.compartmentAt(eye), b = T.compartmentAt(front);
    if (a && b && a !== b) return { ok: false, check: 'room', reason: 'the panel is in another room' };
    return { ok: true, check: null, reason: null };
  };

  // ------------------------------------------------------------ G19.3 / E-044: the tablet is not a remote device; it acts only at the aimed control's plate
  // Note: the tablet opens on the same rule as its UI module (walk mode, no console, no captured keyboard, not paused).
  T.canOpen = () => !!(H.app && H.app.started && !H.app.paused && !H.app.opening && !H.app.newAttemptBusy && !H.app.console && !(H.input && H.input.captured) && H.camera && H.camera.mode === 'walk');
  // Note: the control the E prompt targets right now (any registered plate control), or null.
  T.aimed = () => { const cur = H.interact && H.interact.current; if (!(cur && cur.def && cur.def.id === 'ops-controls')) return null; const a = PC.aimed(); return a ? a.id : null; };
  // Note: reach of an edit or operation: the aimed control's own plate reach (position, side, room), checked on the main thread.
  T.reach = (controlId, ctx) => {
    const c = ctx || {};
    const d = OPS.controls.get(controlId);
    if (!d) return { ok: false, check: 'unknown', reason: 'unknown control' };
    const onPlate = !!d.station && PC.list().some((p) => p.id === controlId && !p.foreign);
    return onPlate ? T.reachLocal(c.eye, d.station, c.stationRec) : { ok: false, check: 'plate', reason: 'this control is not on a panel plate' };
  };

  // ------------------------------------------------------------ G19.4 authority: a programming terminal resolved from the registry for the aimed control (no new authority)
  // Note: unmirrored program primitives, taken before the worker host wraps them, so one tablet edit sends one command to the worker and never a second plain prog.* command.
  const PROG = OPS.prog || {};
  const RAWP = { save: PROG.save, create: PROG.create, saveDraft: PROG.saveDraft, retire: PROG.retire };
  const ROUTE = (controlId) => ({ via: 'tablet', control: controlId });
  const tlabel = (t) => (t ? t.label || t.id : '');
  // Note: E-047/E-048: only bindings move to the tablet; a binding program is an installed BINDING or a BINDING draft or revision text.
  const isBindingText = (txt) => /^\s*BINDING\b/.test(String(txt || ''));
  const names = (txt, controlId) => new RegExp('^\\s*ON\\s+' + String(controlId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s', 'm').test(String(txt || ''));
  // Note: binding programs of a control: installed bindings whose source is the control, plus uninstalled or removed binding programs whose draft or last revision names it.
  T.bindingsOf = (controlId) => {
    const out = new Set();
    for (const b of safe(() => OPS.lang.bindings({ source: controlId }), []) || []) if (b.kind === 'binding') out.add(b.program);
    for (const v of safe(() => OPS.prog.list(), []) || []) {
      if (v.activeRev !== null || out.has(v.id)) continue;
      const g = safe(() => OPS.prog.get(v.id), null);
      if (!g) continue;
      const last = g.revisions.length ? g.revisions[g.revisions.length - 1].text : null;
      const txt = g.draft ? g.draft.text : last;
      if (isBindingText(txt) && names(txt, controlId)) out.add(v.id);
    }
    return [...out];
  };
  T.isBinding = (programId) => {
    const g = safe(() => OPS.prog.get(programId), null);
    if (!g) return false;
    if (g.kind === 'binding') return true;
    const last = g.revisions.length ? g.revisions[g.revisions.length - 1].text : null;
    return g.active === null && isBindingText(g.draft ? g.draft.text : last);
  };
  // Note: candidates = the registry's programming terminals of the control plus every programming terminal that lists one of its binding programs.
  const candidates = (controlId) => {
    const rec = safe(() => OPS.controls.record(controlId), null) || {};
    const ids = new Set(rec.programmingTerminals || []);
    const bp = new Set(T.bindingsOf(controlId));
    if (bp.size) for (const t of OPS.term.list('prog')) if ((safe(() => OPS.prog.list(t.id), []) || []).some((p) => bp.has(p.id))) ids.add(t.id);
    return [...ids];
  };
  const canList = (A, programId) => (safe(() => OPS.prog.list(A.id), []) || []).some((p) => p.id === programId);
  const coversNew = (A, d) => !!A && (!d.subsystem || (A.caps || []).includes(d.subsystem));
  // Note: one row table; the first failing row names the refusal. x = {d, programId, create}.
  const AUTH = [
    { id: 'control', test: (x) => (x.d ? null : 'unknown control') },
    { id: 'registered', test: (x) => (x.cands.length ? null : 'no programming terminal is registered for ' + (x.d.label || x.d.id)) },
    { id: 'role', test: (x) => (x.prog.length ? null : (tlabel(OPS.term.get(x.cands[0])) || x.cands[0]) + ' is not a programming terminal') },
    { id: 'alive', test: (x) => (x.live.length ? null : tlabel(x.prog[0]) + ' has no power') },
    { id: 'binding', test: (x) => (x.create || T.isBinding(x.programId) ? null : (x.programId || 'this program') + ' is not a binding; procedures and automatic programs are edited at their programming terminal') },
    { id: 'chain', test: (x) => (x.create || T.bindingsOf(x.d.id).includes(x.programId) ? null : (x.programId || 'this program') + ' is not a binding of ' + (x.d.label || x.d.id)) },
    { id: 'caps', test: (x) => (x.A ? null : tlabel(x.live[0]) + ' has no authority over ' + (x.create ? x.d.subsystem || 'this control' : x.programId)) },
  ];
  T.authority = (controlId, programId, opts) => {
    const o = opts || {};
    const d = OPS.controls.get(controlId);
    const x = { d, programId: programId || null, create: !!o.create, cands: [], prog: [], live: [], A: null };
    if (d) {
      x.cands = candidates(controlId);
      x.prog = x.cands.map((id) => OPS.term.get(id)).filter((t) => t && t.role === 'prog');
      x.live = x.prog.filter((t) => OPS.term.alive(t.id));
      x.A = x.live.find((t) => (x.create ? coversNew(t, d) : canList(t, programId))) || null;
    }
    for (const r of AUTH) { const why = r.test(x); if (why) return { ok: false, terminal: null, label: null, check: r.id, reason: why }; }
    return { ok: true, terminal: x.A.id, label: tlabel(x.A), check: null, reason: null };
  };
  T.authorityChecks = () => AUTH.map((r) => r.id);
  // Note: the control a binding program names (installed, draft or last revision), and the read-only hint a terminal shows for it.
  T.controlOf = (programId) => {
    const g = safe(() => OPS.prog.get(programId), null);
    if (!g) return null;
    if (g.bindings && g.bindings.length) return g.bindings[0].source;
    const last = g.revisions.length ? g.revisions[g.revisions.length - 1].text : null;
    const m = /^\s*ON\s+(\S+)\s/m.exec(String(g.draft ? g.draft.text : last || ''));
    return m ? m[1] : null;
  };
  T.editHint = (programId) => {
    const id = T.controlOf(programId);
    const e = id ? T.entries().find((x) => x.id === id) : null;
    const place = e ? [e.label, e.stationLabel, e.room].filter(Boolean).join(' · ') : id || 'its control';
    return 'Edit on Ops tablet (Q) at ' + place;
  };
  const refuse = (a) => ({ ok: false, check: a.check, reason: a.reason, authority: null, diags: [] });
  const tag = (r, a) => Object.assign({}, r || { ok: false }, { authority: a.terminal, route: 'tablet' });

  // ------------------------------------------------------------ checked edit commands (worker-whitelisted and mirrored; each re-checks the authority rows)
  T.saveVia = (programId, text, c) => {
    const a = T.authority(c && c.control, programId);
    return a.ok ? tag(RAWP.save(programId, text, a.terminal, ROUTE(c.control)), a) : refuse(a);
  };
  T.draftVia = (programId, text, c) => {
    const a = T.authority(c && c.control, programId);
    return a.ok ? tag(RAWP.saveDraft(programId, text, a.terminal, ROUTE(c.control)), a) : refuse(a);
  };
  T.retireVia = (programId, c) => {
    const a = T.authority(c && c.control, programId);
    return a.ok ? tag(RAWP.retire(programId, a.terminal, ROUTE(c.control)), a) : refuse(a);
  };
  // Note: Add binding: a new binding program whose draft names this control and its first declared event; nothing is installed until Save.
  T.bindingName = (controlId) => {
    let base = String(controlId || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    while (base.length > 38 && base.indexOf('_') >= 0) base = base.slice(base.indexOf('_') + 1);
    base = base.slice(-38).replace(/^[^a-z]+/, '') || 'control';
    let nm = base + '_binding';
    for (let k = 2; safe(() => OPS.prog.find(nm), null); k++) nm = base + '_binding_' + k;
    return nm;
  };
  T.createVia = (c) => {
    const id = c && c.control;
    const a = T.authority(id, null, { create: true });
    if (!a.ok) return refuse(a);
    const nm = T.bindingName(id);
    const r = RAWP.create(nm, a.terminal, Object.assign({ kind: 'binding' }, ROUTE(id)));
    if (!r || !r.ok) return tag(r, a);
    const ev = String(((safe(() => OPS.controls.record(id), null) || {}).events || [])[0] || 'PRESSED').replace(/\(.*$/, '');
    RAWP.saveDraft(r.id, 'BINDING ' + nm + '\n  ON      ' + id + ' ' + ev + '\n  RUN     procedure_name\n  REPEAT  BUSY\nEND', a.terminal, ROUTE(id));
    return tag(r, a);
  };

  // ------------------------------------------------------------ main-thread entries: reach first (position rules live here), then the checked command
  const reached = (ctx) => T.reach(ctx && ctx.control, ctx);
  T.save = (programId, text, ctx) => { const r = reached(ctx); return r.ok ? T.saveVia(programId, text, { control: ctx.control }) : { ok: false, check: r.check, reason: r.reason, diags: [] }; };
  T.draft = (programId, text, ctx) => { const r = reached(ctx); return r.ok ? T.draftVia(programId, text, { control: ctx.control }) : { ok: false, check: r.check, reason: r.reason, diags: [] }; };
  T.retire = (programId, ctx) => { const r = reached(ctx); return r.ok ? T.retireVia(programId, { control: ctx.control }) : { ok: false, check: r.check, reason: r.reason, diags: [] }; };
  T.create = (ctx) => { const r = reached(ctx); return r.ok ? T.createVia({ control: ctx.control }) : { ok: false, check: r.check, reason: r.reason, diags: [] }; };

  // ------------------------------------------------------------ G19.5 Q hint: the second key chip of the E prompt, derived from the control record
  const altCache = new Map();
  T.altOffer = (controlId) => {
    if (!controlId || !T.canOpen()) return null;
    const now = H.time && Number.isFinite(H.time.real) ? H.time.real : 0;
    const hit = altCache.get(controlId);
    if (hit && now - hit.t < 1) return hit.v;
    const rec = safe(() => OPS.controls.record(controlId), null) || {};
    const bound = (rec.bindings || []).some((b) => b.kind === 'binding');
    const text = bound ? 'EDIT BINDING' : T.authority(controlId, null, { create: true }).ok ? 'ADD BINDING' : 'RECORD';
    const v = { key: 'Q', text };
    if (altCache.size > 64) altCache.clear();
    altCache.set(controlId, { t: now, v });
    return v;
  };
  T.altReset = () => altCache.clear();

  // ------------------------------------------------------------ operation (main thread): only at the plate; a refusal fires nothing and names the reach check
  T.operate = (id, action, ctx) => {
    const c = ctx || {};
    const d = OPS.controls.get(id);
    if (!d) return { ok: false, mode: null, event: null, check: 'unknown', reason: 'unknown control' };
    const lr = T.reach(id, c);
    if (!lr.ok) return { ok: false, mode: 'local', event: null, check: lr.check, reason: lr.reason };
    const act = action === undefined && d.kind === 'button' && d.guard && !coverOpen(id) ? 'lift' : action;
    const r = localOp(id, act, { by: 'player', via: 'tablet', local: d.station, hold: c.hold === undefined ? d.kind === 'button' : !!c.hold });
    if (r && r.lifted) return { ok: true, mode: 'local', event: null, lifted: true, check: null, reason: null };
    return { ok: !!r, mode: 'local', event: r || null, check: null, reason: r ? null : 'already in that position' };
  };

  // ------------------------------------------------------------ honest per-control state: source, time, quality (reads only the control asked for)
  T.state = (id, ctx) => {
    const c = ctx || {};
    const d = OPS.controls.get(id);
    if (!d) return null;
    const st = PC.status(id) || { state: 'ready', text: 'Ready', since: null };
    const rec = OPS.controls.record(id) || {};
    const live = !!rec.powered && rec.hostReachable !== false;
    const t = OPS.clock.t;
    const text = live ? st.text : 'Unknown' + (st.since !== null && st.since !== undefined ? ' (last known ' + st.text + ' at ' + OPS.clock.fmt(st.since) + ')' : '');
    const onPlate = !!d.station && PC.list().some((p) => p.id === id && !p.foreign);
    const local = onPlate ? T.reachLocal(c.eye, d.station, c.stationRec) : { ok: false, check: 'plate', reason: 'not on a panel plate' };
    const pos = (OPS.controls.state(id) || {}).position;
    return { id, source: id, t, quality: live ? 'live' : st.since !== null && st.since !== undefined ? 'last-known' : 'unavailable', since: st.since === undefined ? null : st.since, state: live ? st.state : 'unknown', text, position: live ? pos : null, local, operable: local.ok, guardOpen: !!coverOpen(id) };
  };
  // Note: kind verb for the action line; the detent labels of a selector are the selectable actions.
  T.verb = (id) => {
    const d = OPS.controls.get(id);
    if (!d) return null;
    const pos = (OPS.controls.state(id) || {}).position;
    if (d.kind === 'button') return d.guard && !coverOpen(id) ? { label: 'Lift cover', action: 'lift' } : { label: 'Press', action: undefined };
    if (d.kind === 'selector') { const v = d.values || [], i = Math.max(0, v.indexOf(pos)); return { label: 'Select ' + (v[Math.min(v.length - 1, i + 1)] || v[i]), action: 'next', options: v.slice() }; }
    const to = pos === 'on' ? 'OFF' : 'ON';
    return { label: (d.kind === 'key' ? 'Turn key ' : 'Set ') + to, action: to };
  };
  // Note: provenance text for an event record (trace views).
  T.provenance = (ev) => {
    const o = (ev && ev.origin) || {};
    if (o.via !== 'tablet') return o.local ? 'pressed at the plate' : null;
    const t = o.terminal ? OPS.term.get(o.terminal) : null;
    // Note: events saved before E-044 may still carry a remote origin; they are named as they happened.
    return o.remote ? 'pressed on the tablet from ' + (t ? t.label : o.terminal || 'a terminal') : 'pressed on the tablet at the plate';
  };
  OPS.tablet = T;
})();
} catch (e) { __halcyonFileError("95a-ops-tablet.js", e); } }
