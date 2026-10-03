'use strict';
/* ==== 95a-ops-tablet.js ==== */
window.__halcyonFile = "95a-ops-tablet.js";
{ try {
// Note: handheld Ops tablet model (C-034, G19, H16): a view and operator over the physical-control registry; it adds no authority beyond the plate's own contact.
(() => {
  const OPS = H.ops;
  if (!OPS || !OPS.controls || !OPS.panelControls) { H.error('95a-ops-tablet: ops core or panel controls missing'); return; }
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const PC = OPS.panelControls;
  // Note: unmirrored handles, taken before the worker host wraps them, so one tablet operation sends one command to the worker and never two.
  const RAW = { press: OPS.controls.press, set: OPS.controls.set, select: OPS.controls.select };
  const localOp = PC.operate;
  // Note: the cover is main-thread state of the replica (the plate reads it directly), so the mirrored view of it is not used.
  const coverOpen = PC.guardOpen;
  let compOf = OPS.atmo && OPS.atmo.compartmentAt ? OPS.atmo.compartmentAt : null;
  const LINK_RANGE = 6;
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
        subsystem: d.subsystem || null, host: d.host || null, remote: d.remote || false, onPlate: !!p && !!d.station,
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

  // ------------------------------------------------------------ link: the tablet has no radio; it attaches to the nearest placed terminal in the same room
  // Note: the one terminal registry with placed stand points is OPS.ui.terminals (87-ops-ui.js); RC19-rc-4: the old OPS.consoles.terminals read never existed, so the tablet never linked.
  T.terminals = () => (OPS.ui && OPS.ui.terminals ? safe(() => OPS.ui.terminals(), []) : []) || [];
  T.link = (eye, terminals) => {
    if (!eye) return null;
    const list = terminals || T.terminals();
    let best = null;
    for (const t of list) {
      const p = t.stand || t.pos;
      if (!p) continue;
      const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
      if (d > LINK_RANGE) continue;
      const a = T.compartmentAt(eye), b = T.compartmentAt(p);
      if (a && b && a !== b) continue;
      const alive = OPS.term.alive(t.id);
      if (!best || (alive && !best.alive) || (alive === best.alive && d < best.dist)) best = { id: t.id, label: t.label, role: t.role, dist: d, alive };
    }
    return best;
  };

  // ------------------------------------------------------------ remote reach: each check is one table row; the first failing row is the refusal
  const termOf = (x) => (x.link ? OPS.term.get(x.link) : null);
  // Note: remote true = programming terminals of the control's subsystem; remote 'routine' = also Ops and Alt Ops terminals (the same rule as routine members).
  const covers = (t, d) => {
    if (t.role === 'prog') return !!d.subsystem && (t.caps || []).includes(d.subsystem);
    if (d.remote === 'routine') return t.role === 'ops' || t.role === 'altops';
    return false;
  };
  const CHECKS = [
    { id: 'flag', test: (x) => (x.d.remote ? null : 'this control does not accept a networked contact') },
    { id: 'guard', test: (x) => (x.d.guard ? 'a covered control is only operated at its plate' : null) },
    { id: 'key', test: (x) => (x.d.kind === 'key' ? 'a key switch is only operated at its plate' : null) },
    { id: 'host', test: (x) => (x.d.host ? null : 'this control has no network connection') },
    { id: 'damaged', test: (x) => (x.d.alive && !safe(() => x.d.alive(), false) ? 'its panel is damaged' : null) },
    { id: 'link', test: (x) => (x.link && termOf(x) ? null : 'no terminal in range to link to') },
    { id: 'linkdead', test: (x) => (OPS.term.alive(x.link) ? null : 'the linked terminal ' + (termOf(x).label || x.link) + ' has no power') },
    { id: 'authority', test: (x) => (covers(termOf(x), x.d) ? null : (termOf(x).label || x.link) + ' has no authority over ' + (x.d.subsystem || 'this control')) },
    { id: 'power', test: (x) => (OPS.equip.alive(x.d.id) ? null : 'the control has no supply') },
    { id: 'path', test: (x) => (OPS.net.reachable(termOf(x).node, x.d.id) ? null : 'no network path from ' + (termOf(x).label || x.link) + ' to the control') },
  ];
  T.remoteState = (id, link) => {
    const d = OPS.controls.get(id);
    if (!d) return { ok: false, check: 'unknown', reason: 'unknown control' };
    const x = { d, link: link || null };
    for (const c of CHECKS) { const why = c.test(x); if (why) return { ok: false, check: c.id, reason: why }; }
    return { ok: true, check: null, reason: null };
  };
  T.checks = () => CHECKS.map((c) => c.id);

  // Note: one contact through the unmirrored primitives; runs on the replica and again in the worker (command), each re-checking everything.
  function contact(d, action, cx) {
    if (d.kind === 'button') return RAW.press(d.id, cx, { hold: false });
    const pos = (OPS.controls.state(d.id) || {}).position;
    if (d.kind === 'selector') {
      const vals = d.values || [], i = Math.max(0, vals.indexOf(pos));
      const j = action === 'prev' ? Math.max(0, i - 1) : action === 'next' || action === undefined ? Math.min(vals.length - 1, i + 1) : vals.indexOf(action);
      return j < 0 || j === i ? null : RAW.select(d.id, vals[j], cx);
    }
    const on = action === 'ON' || action === 'on' ? true : action === 'OFF' || action === 'off' ? false : typeof action === 'string' && (d.values || []).indexOf(action) >= 0 ? d.values.indexOf(action) === 1 : pos !== 'on';
    return RAW.set(d.id, on, cx);
  }
  // Note: worker command; a refusal fires nothing and names the first failing check.
  T.operateRemote = (id, action, ctx) => {
    const link = ctx && ctx.link;
    const rs = T.remoteState(id, link);
    if (!rs.ok) return { ok: false, mode: 'remote', event: null, check: rs.check, reason: rs.reason };
    const ev = contact(OPS.controls.get(id), action, { terminal: link, by: 'player', via: 'tablet', remote: true });
    return { ok: !!ev, mode: 'remote', event: ev || null, check: null, reason: ev ? null : 'already in that position' };
  };

  // ------------------------------------------------------------ operation (main thread: eye and link are the player's)
  // Note: ctx = {eye, link, mode: 'auto' | 'local' | 'remote', hold}; local first, remote only when the plate is out of reach.
  T.operate = (id, action, ctx) => {
    const c = ctx || {};
    const d = OPS.controls.get(id);
    if (!d) return { ok: false, mode: null, event: null, check: 'unknown', reason: 'unknown control' };
    const mode = c.mode || 'auto';
    const onPlate = !!d.station && PC.list().some((p) => p.id === id && !p.foreign);
    const lr = onPlate ? T.reachLocal(c.eye, d.station, c.stationRec) : { ok: false, check: 'plate', reason: 'this control is not on a panel plate' };
    if (mode !== 'remote' && lr.ok) {
      const act = action === undefined && d.kind === 'button' && d.guard && !coverOpen(id) ? 'lift' : action;
      const r = localOp(id, act, { by: 'player', via: 'tablet', local: d.station, hold: c.hold === undefined ? d.kind === 'button' : !!c.hold });
      if (r && r.lifted) return { ok: true, mode: 'local', event: null, lifted: true, check: null, reason: null };
      return { ok: !!r, mode: 'local', event: r || null, check: null, reason: r ? null : 'already in that position' };
    }
    if (mode === 'local') return { ok: false, mode: 'local', event: null, check: lr.check, reason: lr.reason };
    const rs = T.remoteState(id, c.link);
    if (!rs.ok) return { ok: false, mode: 'remote', event: null, check: rs.check, reason: (lr.reason ? lr.reason + '; ' : '') + rs.reason, local: lr, remote: rs };
    return T.operateRemote(id, action, { link: c.link });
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
    const remote = T.remoteState(id, c.link);
    const pos = (OPS.controls.state(id) || {}).position;
    return { id, source: id, t, quality: live ? 'live' : st.since !== null && st.since !== undefined ? 'last-known' : 'unavailable', since: st.since === undefined ? null : st.since, state: live ? st.state : 'unknown', text, position: live ? pos : null, local, remote, operable: local.ok || remote.ok, how: local.ok ? 'local' : remote.ok ? 'remote' : null, guardOpen: !!coverOpen(id) };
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
    return o.remote ? 'pressed on the tablet from ' + (t ? t.label : o.terminal || 'a terminal') : 'pressed on the tablet at the plate';
  };
  T.LINK_RANGE = LINK_RANGE;
  OPS.tablet = T;
})();
} catch (e) { __halcyonFileError("95a-ops-tablet.js", e); } }
