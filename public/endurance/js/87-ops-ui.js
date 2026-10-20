'use strict';
/* ==== 87-ops-ui.js ==== */
window.__halcyonFile = "87-ops-ui.js";
{ try {
// Note: OPS UI: terminal roster and placement, console props, interaction, focused console workspace and every terminal view (OPS-CONTRACT.md §1, §5; spec §4, §5).
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('87-ops-ui: H.ops core missing'); return; }

  // ------------------------------------------------------------ roster (headless-safe: pure data, registered at load so node tests see the terminals)
  // Note: [id, role, label, wing key, room label, caps, sector, subsystem].
  const ROSTER = [
    ['term.ops.main', 'ops', 'Operations Centre console', 'ops', 'OPERATIONS', ['routine'], 0, null],
    ['term.ops.alt', 'altops', 'Alternate Operations console · Haven D', 'havenD', 'ALT OPS', ['routine'], 3, null],
    ['term.comms.prog', 'prog', 'Comms programming terminal', 'ops', 'COMMS', ['comms'], 0, 'comms'],
    ['term.flight.prog', 'prog', 'Flight Director console', 'ops', 'FLIGHT DIRECTOR', ['flight', 'radiation'], 0, 'flight'],
    ['term.computers.prog', 'prog', 'Sector computers terminal', 'ops', 'SECTOR COMPUTERS', ['computers'], 0, 'computers'],
    ['doc.ops', 'doc', 'Operations documentation terminal', 'ops', 'BRIEFING', [], 0, null],
    ['term.thermal.prog', 'prog', 'Thermal plant programming terminal', 'mh1', 'CONTROL ROOM 1', ['thermal'], 3, 'thermal'],
    ['doc.thermal', 'doc', 'Thermal plant documentation terminal', 'mh1', 'CONTROL ROOM 1', [], 3, null],
    ['term.power.prog', 'prog', 'Power programming terminal', 'switch', 'SWITCHGEAR', ['power', 'lighting'], 3, 'power'],
    ['doc.power', 'doc', 'Power documentation terminal', 'pwr', 'POWER CONTROL', [], 3, null],
    ['term.lifesupport.prog', 'prog', 'Life Support programming terminal', 'eclss', 'ATMOSPHERE CONTROL CENTRE', ['lifesupport', 'boundaries'], 4, 'lifesupport'],
    ['doc.lifesupport', 'doc', 'Life Support documentation terminal', 'eclss', 'ATMOSPHERE CONTROL CENTRE', [], 4, null],
    ['term.water.prog', 'prog', 'Water programming terminal', 'water', 'PUMPS · FILTERS', ['water', 'garden'], 4, 'water'],
    ['doc.water', 'doc', 'Water documentation terminal', 'water', 'PUMPS · FILTERS', [], 4, null],
    ['term.garden.prog', 'prog', 'Grow hall programming terminal', 'growA', 'LED CONTROL · SEEDLINGS', ['garden', 'lighting'], 2, 'garden'],
    ['doc.garden', 'doc', 'Grow hall documentation terminal', 'growA', 'LED CONTROL · SEEDLINGS', [], 2, null],
    ['term.robotics.prog', 'prog', 'Robotics programming terminal', 'fab', 'FABRICATION HALL', ['robotics', 'fabrication'], 5, 'robotics'],
    ['doc.robotics', 'doc', 'Robotics documentation terminal', 'fab', 'FABRICATION HALL', [], 5, null],
    ['term.stores', 'stores', 'Stores terminal · Aquaponics & Stores', 'aqua', 'OFFICE', [], 2, null],
    ['term.stores.vault', 'stores', 'Stores terminal · Spares Vault', 'spares', 'RECEIVING · RFID', [], 5, null],
    ['term.science.prog', 'prog', 'Observatory programming terminal', 'observatory', 'CONTROL ROOM', ['science'], 1, 'science'],
    ['doc.science', 'doc', 'Observatory documentation terminal', 'observatory', 'CONTROL ROOM', [], 1, null],
    ['term.docking.prog', 'prog', 'Hull access programming terminal', 'hull', 'LOCK CONTROL', ['docking', 'robotics'], 5, 'docking'],
    ['doc.docking', 'doc', 'Hull access documentation terminal', 'hull', 'LOCK CONTROL', [], 5, null],
    ['term.transport.prog', 'prog', 'Transport programming terminal · Spoke A', 'lobbyA', 'SPOKE A LOBBY', ['transport'], 0, 'transport'],
    ['info.medical', 'info', 'Medical Centre records terminal', 'medical', 'COUNSELING', [], 0, null],
    ['info.haven', 'info', 'Haven A records terminal', 'core', 'SHELTER COMMONS', [], 0, null],
    // Note: PLOT: Haven A routine/status console for shelter watches (same routine authority as Ops, no editor).
    ['term.ops.haven', 'altops', 'Haven A routine console', 'core', 'SHELTER COMMONS', ['routine'], 0, null],
    ['info.labs', 'info', 'Science offices records terminal', 'science', 'SCIENCE OFFICES', [], 1, null],
  ];
  // Note: equipment panels (spec §4): hardwired to one device, local readings and only the controls the hardware has; wing 'deck' = open ring deck at arc s.
  // Note: control = [label, kind 'call'|'set', member, hint, soft key, physical control id (when 95-ops-controls owns that hardware)]; supply 'device' = panel lit from the device's own supply, 'mech' = mechanical indicators.
  const AREA = { ops: 'Operations Centre', havenD: 'Haven D', mh1: 'Machine Hall 1', switch: 'Switchgear & Storage', pwr: 'Power Conditioning', eclss: 'ECLSS-A · Air Revitalization', water: 'Water Recovery', growA: 'Grow Hall A', fab: 'Fabrication Hall', aqua: 'Aquaponics & Stores', spares: 'Spares Vault · Deck −2', observatory: 'Observatory', hull: 'Hull Access', lobbyA: 'Spoke A Lobby', medical: 'Home Core · Medical Centre', core: 'Home Core · Haven A', science: 'Science Wing', deck: 'Ring deck' };
  const PANELS = [
    { id: 'panel.thermal.pump_b', label: 'Loop B pump · local drive panel', wing: 'mh1', room: 'HEAT EXCHANGE', caps: [], sector: 3, device: 'thermal.pump_b', supply: 'device',
      fields: ['actual_speed', 'flow', 'current', 'control_source', 'speed'], controls: [['Start', 'call', 'start', 'green push-button', 's'], ['Stop', 'call', 'stop', 'red push-button', 'x'], ['Local speed selector', 'set', 'speed', 'rotary selector', null]] },
    { id: 'panel.power.cb.s4.hull', label: 'Breaker s4/hull · switchgear panel', wing: 'switch', room: 'SWITCHGEAR', caps: ['power'], sector: 3, device: 'power.cb.s4.hull', supply: 'mech',
      fields: ['state', 'trip_count', 'current'], controls: [['Close (reclose handle)', 'call', 'close', 'charged spring, ~0.5 s', 'c', 'power.cb.s4.hull.close_button'], ['Open', 'call', 'open', 'manual open', 'o', 'power.cb.s4.hull.open_button']] },
    { id: 'panel.bnd.hull_door_4', label: 'Hull service door 4 · local panel', wing: 'deck', room: 'SECTOR 4 HULL SERVICE DOOR', caps: ['boundaries'], sector: 3, device: 'bnd.hull_door_4', supply: 'device', s: 64 * ((2 * Math.PI * 1675) / 96) - 250,
      fields: ['position', 'sealed', 'blocked', 'dp'], controls: [['Cycle (passage / return)', 'call', 'cycle', 'airlock passage cycle ≈ 2 min each way', 'o', 'bnd.hull_door_4.cycle_button']] },
    { id: 'panel.comms.receiver_b', label: 'Receiver B rack · front panel', wing: 'ops', room: 'COMMS', caps: [], sector: 0, device: 'comms.receiver_b', supply: 'device',
      fields: ['mode', 'temperature', 'ready', 'lock', 'pointing_error', 'band', 'link_rate'], controls: [] },
  ];
  const TS = new Map();
  for (const [id, role, label, wing, room, caps, sector, subsystem] of ROSTER) {
    const st = { power: null, damaged: false };
    const t = OPS.term.add({ id, role, label, area: AREA[wing] || wing, room, wing, caps: caps.slice(), sector, subsystem, node: id, pos: null, normal: null,
      alive: () => !st.damaged && (!st.power || safe(() => st.power.powered(), true)) });
    TS.set(id, { t, st });
    OPS.net.edge({ a: id, b: 'net.sector.' + (sector + 1) });
  }
  for (const P of PANELS) {
    const st = { power: null, damaged: false };
    const devAlive = () => (P.supply === 'mech' ? true : !OPS.equip.get(P.device) || safe(() => OPS.equip.alive(P.device), true));
    const t = OPS.term.add({ id: P.id, role: 'panel', label: P.label, area: AREA[P.wing] || P.wing, room: P.room, wing: P.wing, caps: P.caps.slice(), sector: P.sector, subsystem: null, node: P.id, pos: null, normal: null,
      device: P.device, panel: P, alive: () => !st.damaged && devAlive() });
    TS.set(P.id, { t, st });
    // Note: local hardwired leaf edge: the panel reaches only its own device and never joins the sector network.
    OPS.net.edge({ id: P.id + '~local', a: P.id, b: P.device, kind: 'data', local: true });
  }
  function safe(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }

  // Note: headless half: power attachment (PLANT's buses exist after their init) and damage persistence.
  H.addModule({
    name: 'ops-terms',
    order: 97.5,
    headless: true,
    lateInit() {
      for (const [id, { t, st }] of TS) {
        if (t.role === 'panel') continue;
        if (OPS.power && OPS.power.attach) {
          try { st.power = OPS.power.attach(id, { bus: 'power.bus.s' + (t.sector + 1), kW: t.role === 'ops' || t.role === 'altops' ? 0.8 : 0.35, priority: t.role === 'ops' || t.role === 'altops' ? 1 : 2 }) || null; } catch (e) { H.warn('ops-ui: power.attach ' + id + ' failed: ' + e.message); }
        }
      }
      if (OPS.prog && typeof OPS.prog.installer === 'function') OPS.prog.installer(installPanelPrograms);
      OPS.persist.register('terminals', {
        save: () => Object.fromEntries([...TS].filter(([, v]) => v.st.damaged).map(([k]) => [k, { damaged: true }])),
        load(d) { for (const [k, v] of TS) v.st.damaged = !!(d && d[k] && d[k].damaged); },
      });
    },
  });
  // Note: other owners may mark a terminal physically damaged (debris, fire); the terminal then goes dark.
  OPS.termDamage = (id, damaged = true) => { const v = TS.get(id); if (v) v.st.damaged = !!damaged; };

  // Note: manual lookup from a reference string such as "CTRL-LINK §4.2" (id, ref, code, aliases or title prefix).
  function manualsFor(ref) {
    const rr = OPS.content && OPS.content.resolveRef ? safe(() => OPS.content.resolveRef(ref), null) : null;
    if (rr) { const d = OPS.docs.get(rr.manual, rr.rev) || OPS.docs.get(rr.manual); if (d) return [d]; }
    const key = String(ref || '').replace(/\s*§.*$/, '').replace(/\s*·.*$/, '').trim().toUpperCase();
    if (!key) return [];
    const all = OPS.docs.list();
    const hit = all.filter((d) => [d.id, d.ref, d.code, ...(d.aliases || [])].some((x) => x && String(x).toUpperCase() === key));
    const list = hit.length ? hit : all.filter((d) => String(d.title || '').toUpperCase().startsWith(key));
    const best = new Map();
    for (const d of list) if (!best.has(d.id) || best.get(d.id).rev < d.rev) best.set(d.id, d);
    return [...best.values()];
  }
  function docTerminalsFor(refs, device) {
    const out = new Set();
    for (const r of refs || []) for (const d of manualsFor(r)) { if (d.terminal) out.add(d.terminal); for (const x of d.terminals || []) out.add(x); }
    const dev = device && OPS.equip.get(device);
    if (dev) {
      if (dev.docTerminal) out.add(dev.docTerminal);
      for (const i of dev.interfaces || []) { const dc = OPS.catalog.get(i.code, i.version); const m = dc && dc.manual && OPS.docs.get(dc.manual); if (m && m.terminal) out.add(m.terminal); }
    }
    return [...out];
  }

  // ------------------------------------------------------------ §12 console facts (headless-safe): Save, program starters, control records, physical panel controls
  // Note: installed source is scanned per revision for its own trigger and the programs it RUNs; LANG/CORE APIs win when present.
  const srcCache = new Map();
  const SRC_HEAD = /^\s*(PROCEDURE|RULE|BINDING|CONTROLLER|ON)\b/m;
  function srcFacts(id, rev, text) {
    const k = id + '@' + rev;
    const hit = srcCache.get(id);
    if (hit && hit.k === k) return hit.f;
    const f = { head: null, runs: [], on: [], when: null, edge: false, level: false, sched: null, rate: null, repeat: null };
    const t = String(text || '');
    const hm = SRC_HEAD.exec(t);
    f.head = hm ? hm[1] : null;
    for (const m of t.matchAll(/\bRUN\s+([a-z][a-z0-9_]*)/g)) if (!f.runs.includes(m[1])) f.runs.push(m[1]);
    for (const m of t.matchAll(/^\s*ON\s+([a-z][\w.]*)\s+([A-Z][A-Z_]*)/gm)) f.on.push({ source: m[1], event: m[2] });
    const w = /^\s*WHEN\s+(.+)$/m.exec(t);
    f.when = w ? w[1].trim() : null;
    f.edge = /^\s*EDGE\b/m.test(t);
    f.level = /^\s*LEVEL\b/m.test(t);
    const sc = /^\s*(AT|EVERY)\s+(.+)$/m.exec(t);
    f.sched = sc ? sc[1] + ' ' + sc[2].trim() : null;
    const rt = /^\s*RATE\s+([\d.]+\s*\w+)/m.exec(t);
    f.rate = rt ? rt[1] : null;
    const rp = /^\s*REPEAT\s+([A-Z]+)/m.exec(t);
    f.repeat = rp ? rp[1] : null;
    srcCache.set(id, { k, f });
    return f;
  }
  const factsByProg = new Map();
  function allPrograms() {
    const P = OPS.prog;
    if (!P || !P.list || !P.get) return [];
    const out = [];
    for (const v of safe(() => P.list(), []) || []) {
      // Note: facts are cached per installed revision so a 1 Hz refresh does not rebuild every program view.
      const hit = factsByProg.get(v.id);
      let f;
      if (hit && hit.rev === v.activeRev) f = hit.f;
      else { const g = safe(() => P.get(v.id), null); f = srcFacts(v.id, v.activeRev, g && g.active ? g.active.text : ''); factsByProg.set(v.id, { rev: v.activeRev, f }); }
      out.push({ id: v.id, name: v.name, kind: v.kind, rev: v.activeRev, host: v.host, subsystem: v.subsystem, running: v.running, f });
    }
    return out;
  }
  // Note: how a program is started: bindings and ON triggers naming it, rules and schedules running it, programs calling it (spec §12.3).
  function programStarts(id) {
    const P = OPS.prog;
    if (P && P.starters) { const r = safe(() => P.starters(id), null); if (Array.isArray(r)) return r; }
    const all = allPrograms();
    const me = all.find((x) => x.id === id);
    if (!me) return [];
    const out = [];
    const self = me.f;
    if (self.on.length) for (const o of self.on) out.push({ kind: 'event', via: me.id, name: me.name, rev: me.rev, source: o.source, event: o.event, self: true });
    if (self.when) out.push({ kind: self.edge ? 'edge' : 'level', via: me.id, name: me.name, rev: me.rev, condition: self.when, self: true });
    if (self.sched) out.push({ kind: 'schedule', via: me.id, name: me.name, rev: me.rev, condition: self.sched, self: true });
    if (me.kind === 'controller' || self.head === 'CONTROLLER') out.push({ kind: 'controller', via: me.id, name: me.name, rev: me.rev, rate: self.rate, self: true });
    for (const q of all) {
      if (q.id === id || !q.f.runs.includes(me.name)) continue;
      const k = q.f.head === 'BINDING' || (q.f.on.length && q.kind !== 'rule') ? 'binding' : q.kind === 'rule' || q.f.when || q.f.sched ? 'rule' : 'program';
      out.push({ kind: k, via: q.id, name: q.name, rev: q.rev, source: q.f.on[0] ? q.f.on[0].source : null, event: q.f.on[0] ? q.f.on[0].event : null, condition: q.f.when || q.f.sched || null, repeat: q.f.repeat });
    }
    return out;
  }
  function startText(s) {
    // Note: human control labels come from 87a-ops-progui.js (legend of the control registry); the raw form below is the fallback before it loads.
    const hu = OPS.progui && OPS.progui.startOf ? safe(() => OPS.progui.startOf(s), null) : null;
    if (hu && hu.text) return hu.text;
    if (s.kind === 'event' || s.kind === 'binding') return `${s.source || '?'} ${s.event || ''} → ${s.self ? 'this program' : s.name + ' r' + s.rev}${s.repeat ? ' · repeat ' + s.repeat : ''}`;
    if (s.kind === 'edge' || s.kind === 'level') return `${s.kind.toUpperCase()} condition ${s.condition}`;
    if (s.kind === 'schedule') return `schedule ${s.condition}`;
    if (s.kind === 'controller') return `continuous controller${s.rate ? ' at ' + s.rate : ''}`;
    if (s.kind === 'rule') return `rule ${s.name} r${s.rev}${s.condition ? ' · ' + s.condition : ''}`;
    return `RUN from ${s.name} r${s.rev}`;
  }
  // Note: physical controls from CORE's registry (H.ops.controls), else control equipment with CTL_* interfaces.
  function controlsList() {
    const C2 = OPS.controls;
    if (C2 && C2.list) return (safe(() => C2.list(), []) || []).filter((c) => c && c.id).sort((a, b) => a.id.localeCompare(b.id));
    return OPS.equip.list((d) => (d.interfaces || []).some((i) => /^CTL_/.test(i.code))).map((e) => ({ id: e.id, label: e.label, kind: null, events: [], host: e.host || null, subsystem: e.subsystem || null })).sort((a, b) => a.id.localeCompare(b.id));
  }
  // Note: consultable control record: events, installed bindings with revisions, host, receiving programs, programming and documentation terminals.
  function controlRecord(id) {
    const C2 = OPS.controls;
    const cr = C2 && C2.record ? safe(() => C2.record(id), null) : null;
    const c = C2 && C2.get ? safe(() => C2.get(id), null) : null;
    const dev = OPS.equip.get(id);
    if (!cr && !dev) return null;
    const rec = { id, label: (c && c.label) || (dev && dev.label) || id, kind: (cr && cr.kind) || (c && c.kind) || null, interfaces: dev ? (dev.interfaces || []).map((i) => i.code + ' v' + i.version) : [], events: cr ? cr.events.slice() : [], host: (cr && cr.host) || (dev && dev.host) || null, bus: (cr && cr.bus) || null, powered: cr ? cr.powered : null, hostReachable: cr ? cr.hostReachable : null, position: cr ? cr.position : null, subsystem: (cr && cr.subsystem) || (dev && dev.subsystem) || null, where: dev && dev.location ? [dev.location.room, dev.location.area].filter(Boolean).join(' · ') : '', bindings: [], receivers: [], progTerms: [], docTerms: [], manuals: [], last: cr && cr.lastEvents ? cr.lastEvents.slice() : [] };
    if (cr) for (const b of cr.bindings) rec.bindings.push({ id: b.id, kind: b.kind, program: b.program, rev: b.rev, event: b.event, entry: b.entry, repeat: b.repeat, host: b.host, sub: true });
    // Note: installed source that names this control without an active subscription is listed honestly (e.g. a binding whose revision does not validate).
    for (const q of allPrograms()) for (const o of q.f.on) if (o.source === id && !rec.bindings.some((b) => b.program === q.id)) rec.bindings.push({ id: q.id, kind: 'binding', program: q.id, rev: q.rev, event: o.event, entry: q.f.runs[0] || null, repeat: q.f.repeat, host: q.host, sub: !cr });
    rec.receivers = [...new Set([...(cr ? cr.receivers : []), ...rec.bindings.filter((b) => b.sub).map((b) => b.entry || b.program)].filter(Boolean))];
    // Note: programming terminals: CORE's list plus every terminal that lists a binding program (where it is edited and saved).
    const pt = new Set(cr ? cr.programmingTerminals : []);
    const P = OPS.prog;
    const bp = new Set(rec.bindings.map((b) => b.program).filter(Boolean));
    if (bp.size && P && P.list) for (const t of OPS.term.list('prog')) if ((safe(() => P.list(t.id), []) || []).some((p) => bp.has(p.id))) pt.add(t.id);
    rec.progTerms = [...pt];
    for (const x of cr ? cr.documentation : []) { if (OPS.term.get(x)) rec.docTerms.push(x); else rec.manuals.push(x); }
    for (const x of docTerminalsFor(rec.manuals, dev ? id : null)) if (!rec.docTerms.includes(x)) rec.docTerms.push(x);
    return rec;
  }
  function controlLines(rec, termId) {
    if (!rec) return [];
    const tl = (x) => (OPS.term.get(x) || {}).label || x;
    const sc = OPS.progui && OPS.progui.startControlText && rec.bindings.length ? safe(() => OPS.progui.startControlText(rec.id, termId), null) : null;
    const L = [...(sc ? [sc] : []), `Control    ${rec.id}${rec.label && rec.label !== rec.id ? ' · ' + rec.label : ''}`, `Kind       ${rec.kind || '—'}${rec.interfaces.length ? ' · ' + rec.interfaces.join(', ') : ''}${rec.position !== null && rec.position !== undefined ? ' · position ' + rec.position : ''}`, `Events     ${rec.events.join(', ') || '—'}`, `Host       ${rec.host || '—'}${rec.hostReachable === false ? ' · NO PATH' : ''}${rec.bus ? ' · supply ' + rec.bus : ''}${rec.powered === false ? ' · UNPOWERED' : ''}`];
    if (!rec.bindings.length) L.push('Bindings   none installed · operating it starts nothing');
    rec.bindings.forEach((b, i) => L.push(`${i ? '          ' : 'Bindings  '} ${b.id}${b.program && b.program !== b.id ? ' (' + b.program + ')' : ''}${b.rev !== null && b.rev !== undefined ? ' r' + b.rev : ''} · ${b.event || '?'} → ${b.entry || b.program || '?'}${b.repeat ? ' · repeat ' + b.repeat : ''}${b.sub === false ? ' · NOT SUBSCRIBED' : ''}`));
    L.push(`Receiving  ${rec.receivers.join(', ') || '—'}`);
    L.push(`Program at ${rec.progTerms.map(tl).join(' · ') || '—'}`);
    L.push(`Manuals    ${rec.manuals.join(', ') || '—'}${rec.docTerms.length ? ' · at ' + rec.docTerms.map(tl).join(' · ') : ''}`);
    for (const e of rec.last.slice().reverse()) L.push(`Last event ${e.id} ${e.event} · ${OPS.clock.fmt(e.t)} · ${e.status}${e.reason ? ' · ' + e.reason : ''}`);
    return L;
  }
  // Note: Save = validate + install at the next interpreter boundary (spec §12.4, LANG's prog.save); the console keeps the last result for its message line.
  const saveLog = new Map();
  function saveProgram(id, text, tid) {
    const P = OPS.prog;
    let r;
    // Note: E-047: a terminal never saves a binding program; bindings are edited on the Ops tablet at their control (the tablet saves through OPS.tablet, not here).
    const T = OPS.tablet;
    const hint = T && T.isBinding && safe(() => T.isBinding(id), false) ? safe(() => T.editHint(id), null) || 'Edit on Ops tablet (Q) at the control' : null;
    if (hint) { const g = P && P.get ? safe(() => P.get(id), null) : null; return { ok: false, installed: false, rev: g && g.active ? g.active.rev : null, check: 'tablet', diags: [{ code: 'V-CAP-0160', severity: 'error', msg: hint }], note: hint }; }
    if (!P || !P.save) r = { ok: false, installed: false, rev: null, diags: [{ code: '—', msg: 'procedure store not responding' }], note: 'installed revision unchanged' };
    else r = safe(() => P.save(id, text, tid), null) || { ok: false, installed: false, rev: null, diags: [{ code: '—', msg: 'controller fault during Save' }], note: 'installed revision unchanged' };
    saveLog.set(id, { t: OPS.clock.t, ok: !!r.ok, rev: r.rev, diags: r.diags || [], note: r.note || '', text: String(text) });
    return r;
  }
  // Note: the live-installation consequence of saving this source now (spec §12.4), shown before Save.
  function consequence(id, text) {
    const P = OPS.prog, R = OPS.runs;
    const g = P && P.get ? safe(() => P.get(id), null) : null;
    const f = srcFacts(id + '#draft', String(text || '').length + ':' + String(text || '').slice(0, 64), text);
    const rev = g && g.active ? g.active.rev : null;
    const L = [];
    const live = R && R.list ? (safe(() => R.list({ program: id, status: ['running', 'waiting'] }), []) || []) : [];
    if (f.head === 'CONTROLLER') L.push(`Running controller: from its next cycle${f.rate ? ' (' + f.rate + ')' : ''} it executes the saved revision, so its outputs can change within seconds; physical limits still apply.`);
    else if (f.head === 'BINDING') L.push(`The next ${f.on.map((o) => { const c = OPS.progui && OPS.progui.controlInfo ? safe(() => OPS.progui.controlInfo(o.source), null) : null; return c ? 'use of ' + c.human : o.event + ' of ' + o.source; }).join('; ') || 'event'} uses the saved binding. Saving is not a press: nothing runs now.`);
    else if (f.on.length) L.push(`Subscribes to ${f.on.map((o) => o.source + ' ' + o.event).join(', ')}; installation is not that event, only the next one starts work.`);
    else if (f.when) L.push(f.edge ? 'EDGE trigger: only a new transition starts work; a condition already true does not.' : `LEVEL condition: checked at its next evaluation; if "${f.when}" already holds it starts work then.`);
    else if (f.sched) L.push(`Schedule ${f.sched}: the next scheduled time applies; Save does not fire it.`);
    else L.push('Save installs the revision only. Nothing runs now.');
    if (live.length) L.push(`${live.map((r) => r.id).join(', ')} continue${live.length > 1 ? '' : 's'} on the saved revision at the next instruction boundary; issued operations continue.`);
    L.push(rev !== null ? `If Save fails, r${rev} keeps running and the draft is kept.` : 'Nothing is installed yet; a failed Save keeps the draft.');
    return L;
  }
  // Note: equipment panels are physical control panels: each fitted control has a stable id and fires its typed event; installed bindings decide what happens.
  const panelCtlId = (P, member) => { const c = P.controls.find((x) => x[2] === member); return (c && c[5]) || P.id + '.' + member; };
  function panelSubsystem(P) { const d = OPS.equip.get(P.device); const k = P.id.split('.')[1]; return (d && d.subsystem) || ({ bnd: 'boundaries' })[k] || k; }
  // Note: selector detents of the local speed selector (the drive's own rotary switch).
  const DETENTS = { speed: ['40 %', '60 %', '80 %', '100 %'] };
  function registerPanelControls() {
    const C2 = OPS.controls;
    if (!C2 || !C2.add) return false;
    for (const P of PANELS) for (const [label, kind, member, , , phys] of P.controls) {
      // Note: hardware that 95-ops-controls registers keeps its one identity; the panel view only operates it.
      if (phys) continue;
      const id = panelCtlId(P, member);
      if (C2.get && safe(() => C2.get(id), null)) continue;
      const T = TS.get(P.id);
      safe(() => C2.add({ id, label: P.label.split(' · ')[0] + ' · ' + label, kind: kind === 'set' ? 'selector' : 'button', values: kind === 'set' ? (DETENTS[member] || []).slice() : undefined, host: P.id, subsystem: panelSubsystem(P), area: AREA[P.wing] || P.wing, room: P.room, panel: P.id, device: P.device, alive: () => !!(T && T.t.alive()) }));
    }
    return true;
  }
  registerPanelControls();
  // Note: operating a panel control is a physical contact: CORE fires its event, installed bindings decide what happens.
  function panelPress(tid, member, value) {
    const T = OPS.term.get(tid), P = T && T.panel;
    if (!P) return { ok: false, why: 'not a panel' };
    const c = P.controls.find((x) => x[2] === member);
    if (!c) return { ok: false, why: 'no such control on this panel' };
    if (!OPS.term.alive(tid)) return { ok: false, why: 'panel dark' };
    const id = panelCtlId(P, member);
    const ctx = { terminal: tid, local: true };
    const C2 = OPS.controls;
    if (c[5] && !(C2 && C2.get && C2.get(id))) return { ok: false, control: id, why: 'control not registered' };
    if (C2 && C2.get && C2.get(id)) {
      const ev = c[1] === 'set' ? safe(() => C2.select(id, value, ctx), null) : safe(() => C2.press(id, ctx, { hold: false }), null);
      if (!ev) return { ok: false, control: id, why: c[1] === 'set' ? 'already at ' + value : 'no contact' };
      return { ok: ev.status === 'delivered', fired: true, control: id, event: ev.event, ev, why: ev.status === 'delivered' ? null : ev.status === 'no-receiver' ? 'no binding installed · nothing started' : ev.reason || ev.status };
    }
    // Note: HACK: core without the event system (pre-§12 builds): the panel wiring drives its device directly.
    const D = OPS.dispatch;
    const r = c[1] === 'set' ? safe(() => D.set(P.device, member, value, ctx), null) : safe(() => D.call(P.device, member, {}, ctx), null);
    return { ok: !!(r && r.ok), fired: false, control: id, op: r && r.op, why: r && r.diag ? r.diag.code : null };
  }
  // Note: the pump B drive panel's own receiving programs and bindings (hosted at the panel: they reach the drive over its local wiring only); editable at the thermal programming terminal.
  const PANEL_PROGRAMS = [
    { id: 'pump_b_local_start', text: ['PROCEDURE pump_b_local_start', '', 'SETTINGS', '  pump : PUMP_CTL = thermal.pump_b', '', 'STEPS', '  010  pump.start', '         RESULT run', 'END'] },
    { id: 'pump_b_local_stop', text: ['PROCEDURE pump_b_local_stop', '', 'SETTINGS', '  pump : PUMP_CTL = thermal.pump_b', '', 'STEPS', '  010  pump.stop', '         RESULT halt', 'END'] },
    { id: 'pump_b_local_speed', text: ['PROCEDURE pump_b_local_speed', '', 'SETTINGS', '  pump   : PUMP_CTL = thermal.pump_b', '  detent : TEXT     = "60 %"', '', 'STEPS',
      '  010  IF detent = "40 %"', '  020    SET pump.speed VALUE 40 %', '       ENDIF', '  030  IF detent = "60 %"', '  040    SET pump.speed VALUE 60 %', '       ENDIF',
      '  050  IF detent = "80 %"', '  060    SET pump.speed VALUE 80 %', '       ENDIF', '  070  IF detent = "100 %"', '  080    SET pump.speed VALUE 100 %', '       ENDIF', 'END'] },
    { id: 'bind.pump_b_panel_start', kind: 'binding', text: ['BINDING pump_b_panel_start', '  ON      panel.thermal.pump_b.start PRESSED', '  RUN     pump_b_local_start', '  REPEAT  IGNORE', 'END'] },
    { id: 'bind.pump_b_panel_stop', kind: 'binding', text: ['BINDING pump_b_panel_stop', '  ON      panel.thermal.pump_b.stop PRESSED', '  RUN     pump_b_local_stop', '  REPEAT  QUEUE', 'END'] },
    { id: 'bind.pump_b_panel_speed', kind: 'binding', text: ['BINDING pump_b_panel_speed', '  ON      panel.thermal.pump_b.speed SELECTED', '  RUN     pump_b_local_speed', '            detent = event.value', '  REPEAT  QUEUE', 'END'] },
  ];
  function installPanelPrograms() {
    const P = OPS.prog, L = OPS.lang;
    if (!P || !P.install || !L || !L.validate || !P.get) return;
    for (const d of PANEL_PROGRAMS) {
      const text = d.text.join('\n');
      if (P.get(d.id)) { if (typeof P.upgradeFactory === 'function') P.upgradeFactory(Object.assign({ by: 'installation record' }, d, { text })); continue; }
      // Note: install only source the interpreter accepts (older interpreters without BINDING skip the bindings).
      const v = safe(() => L.validate(text, { program: d.id }), null);
      if (!v || !v.ok) { H.warn('ops-ui: panel program ' + d.id + ' not installed: ' + (v && v.diags ? v.diags.map((x) => x.code + ' ' + (x.msg || '')).join('; ') : 'validator fault')); continue; }
      safe(() => P.install({ id: d.id, name: d.id.replace(/^bind\./, ''), kind: d.kind || 'procedure', host: 'panel.thermal.pump_b', subsystem: 'thermal', rev: 1, text, by: 'installation record' }));
    }
  }
  // Note: shared hint builder (Controls tab, Ops tablet): where a control is, what it starts, what it did last; pure read of registered data, no per-control strings (G20.4).
  function controlHint(rec, termId) {
    if (!rec) return null;
    const PG = OPS.progui;
    const info = PG && PG.controlInfo ? safe(() => PG.controlInfo(rec.id), null) : null;
    const tl = (x) => (OPS.term.get(x) || {}).label || x;
    const anchor = info && info.anchor || null;
    const place = info && info.place ? info.place + (anchor ? (anchor === termId ? ', beside this terminal' : ', beside ' + tl(anchor)) : '') : (rec.where || 'Place not reported');
    const bs = rec.bindings.filter((b) => b.program);
    const procName = (b) => { const id = b.entry || b.program; const p = id && OPS.prog && OPS.prog.list ? (safe(() => OPS.prog.list(), []) || []).find((x) => x.id === id) : null; return (p && p.name ? p.name : id || '?').replace(/^bind\./, '').replace(/[._]+/g, ' '); };
    const starts = bs.length ? 'starts ' + procName(bs[0]) + (bs.length > 1 ? ' (+' + (bs.length - 1) + ')' : '') : 'starts nothing';
    const last = rec.last && rec.last.length ? rec.last[0] : null;
    const evRun = last && OPS.runs && OPS.runs.list ? (safe(() => OPS.runs.list({ limit: 200 }), []) || []).find((r) => r.origin && r.origin.event === last.id) : null;
    return { id: rec.id, legend: info ? info.legend : rec.label, human: info ? info.human : rec.label, place, area: info && info.area || null, held: rec.progTerms.includes(termId), beside: !!anchor && anchor === termId, starts, bindings: bs, last, lastRun: evRun ? evRun.id : null, lastRunStatus: evRun ? evRun.status : null, manuals: rec.manuals.slice(), docTerms: rec.docTerms.slice() };
  }
  OPS.consoles = { controlHint, programStarts, startText, controls: controlsList, controlRecord, controlLines, save: saveProgram, lastSave: (id) => saveLog.get(id) || null, consequence, panelPress, panelControlId: (tid, member) => { const T = OPS.term.get(tid); return T && T.panel ? panelCtlId(T.panel, member) : null; } };

  if (typeof document === 'undefined' || !document.createElement || typeof window === 'undefined' || !window.getComputedStyle) return;

  // ------------------------------------------------------------ helpers
  const C = H.C;
  const fmtT = (t) => (Number.isFinite(t) ? OPS.clock.fmt(t) : '—');
  // Note: V-066: a quantity and its unit are joined by a no-break space, so a narrow column never splits '47 min' across two lines.
  const NB = '\u00a0';
  // Note: G21.6: a status text keeps its state word (up to the first ' · ' or ' — ', at most 3 words) as the only bold fragment; the rest is plain.
  const statusNodes = (text, bad) => {
    const s = String(text === undefined || text === null ? '' : text);
    if (!bad || !s) return [s];
    let head = /^.*?(?= · | — |$)/.exec(s)[0];
    const w = head.split(' ');
    if (w.length > 3) head = w.slice(0, 3).join(' ');
    return [OPS.grid.strong('attention', head), s.slice(head.length)];
  };
  // Note: setStatus(cell, text, bad[, patch]) fills a status cell; patch mode rewrites only when text or marking changed (1 Hz in-place refresh).
  const setStatus = (cell, text, bad, patch) => {
    const want = OPS.grid.nb(String(text === undefined || text === null ? '' : text));
    if (patch && cell.textContent === want && !!cell.querySelector('[data-strong]') === !!(bad && want)) return;
    while (cell.firstChild) cell.removeChild(cell.firstChild);
    for (const n of statusNodes(want, bad)) cell.appendChild(typeof n === 'string' ? document.createTextNode(n) : n);
  };
  const fmtAge = (a) => (!Number.isFinite(a) ? '—' : a < 1 ? 'now' : a < 90 ? Math.round(a) + NB + 's' : a < 5400 ? Math.round(a / 60) + NB + 'min' : a < 172800 ? (a / 3600).toFixed(1) + NB + 'h' : Math.round(a / 86400) + NB + 'd');
  const fmtDur = (a) => { if (!Number.isFinite(a)) return '—'; a = Math.max(0, a); const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s = Math.floor(a % 60); return (h ? h + NB + 'h ' : '') + (h || m ? String(m).padStart(h ? 2 : 1, '0') + NB + 'min ' : '') + (h ? '' : String(s).padStart(2, '0') + NB + 's'); };
  function fmtVal(v) {
    if (v === null || v === undefined) return '—';
    if (OPS.isQty(v)) return OPS.qtyFormat(v);
    if (typeof v === 'number') return OPS.fmtNum(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(fmtVal).join(', ');
    if (typeof v === 'object' && v.id) return v.id;
    return safe(() => JSON.stringify(v), String(v));
  }
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  const lang = () => (OPS.lang && OPS.lang.validate ? OPS.lang : null);
  const prog = () => (OPS.prog && OPS.prog.list ? OPS.prog : null);
  const runs = () => (OPS.runs && OPS.runs.list ? OPS.runs : null);
  const termLabel = (id) => { const t = OPS.term.get(id); return t ? t.label : id || '—'; };
  function termIdOf(x) {
    if (!x || OPS.term.get(x)) return x;
    const s = String(x).trim();
    const hit = OPS.term.list().find((t) => t.label === s || s.startsWith(t.label + ' ·') || s.startsWith(t.label + ' ('));
    return hit ? hit.id : s;
  }
  const termWhere = (id) => { const t = OPS.term.get(id); return t ? t.label + (t.area ? ' · ' + t.area : '') : id || '—'; };
  const qualClass = (q) => (q === 'good' ? 'q-good' : q === 'stale' ? 'q-stale' : q === 'none' ? 'q-none' : 'q-bad');

  // ------------------------------------------------------------ telemetry reading for views (never raises diagnostics; unreachable → last sample marked stale)
  const lastSample = new Map();
  const reachCache = new Map();
  let reachStamp = -1;
  function reachable(from, id) {
    if (reachStamp !== OPS.clock.tick) { reachCache.clear(); reachStamp = OPS.clock.tick; }
    const k = from + '>' + id;
    if (!reachCache.has(k)) reachCache.set(k, safe(() => OPS.net.reachable(from, id), false));
    return reachCache.get(k);
  }
  function readField(tid, dev, field) {
    const t = OPS.term.get(tid);
    const reach = !t || reachable(t.node, dev.id);
    const key = dev.id + '.' + field;
    if (reach && dev.impl && dev.impl.read) {
      const s = safe(() => dev.impl.read(field, { terminal: tid, view: true }), null);
      if (s) { lastSample.set(key, s); return { s, reach }; }
    }
    const last = lastSample.get(key);
    return { s: last ? Object.assign({}, last, { quality: reach ? last.quality : 'stale' }) : null, reach };
  }
  function membersOf(dev, kinds) {
    const out = [];
    for (const i of dev.interfaces || []) {
      const d = OPS.catalog.get(i.code, i.version);
      if (!d) continue;
      for (const m of Object.values(d.members)) if (kinds.includes(m.kind)) out.push(m);
    }
    return out;
  }

  // ------------------------------------------------------------ CSS
  const CSS = `
  #ops-ws { position: fixed; left: 5vw; right: 5vw; top: 5vh; bottom: 6vh; z-index: 14; display: none; flex-direction: column; color: var(--ink);
    background: var(--paper); border: 1px solid var(--ink); border-radius: 0; box-shadow: 0 0 0 6px var(--line);
    font: 400 var(--fs)/var(--lh) var(--font, system-ui, sans-serif); user-select: text; -webkit-user-select: text; outline: none; }
  body.ops-console #ops-ws { display: flex; }
  body.ops-console #hud-prompt, body.ops-console #hud-crosshair { visibility: hidden; }
  body.paused #ops-ws { display: none !important; }
  #ops-ws * { box-sizing: border-box; }
  #ops-ws .hd { display: flex; align-items: center; gap: 16px; padding: 4px 16px; border-bottom: 1px solid var(--line); background: var(--paper); }
  #ops-ws .hd .who { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; gap: 0; }
  #ops-ws .hd .tl { font-weight: 700; line-height: var(--lh); min-width: 0; overflow-wrap: anywhere; }
  #ops-ws .hd .sub { color: var(--muted); font-size: var(--fs-sm); min-width: 0; line-height: var(--lh-sm); overflow-wrap: anywhere; }
  #ops-ws .hd .st { display: flex; flex-direction: column; align-items: flex-end; flex: none; gap: 0; }
  #ops-ws .hd .st .row2 { display: flex; gap: 16px; align-items: baseline; }
  #ops-ws .hd .clk, #ops-ws .hd .esc, #ops-ws .hd .st .sub { white-space: nowrap; }
  @media (max-width: 1100px) {
    #ops-ws .hd { gap: 8px; padding: 2px 12px; }
    #ops-ws .hd .esc .lv { display: none; }
    #ops-ws .nav { width: 140px; } #ops-ws .nav button { padding: 4px 8px 4px 10px; }
    #ops-ws .main { padding: 8px 12px 12px; }
    #ops-ws .row.split { flex-direction: column; align-items: stretch; }
    #ops-ws .row.split > .lst { width: auto !important; max-height: 22vh !important; }
    #ops-ws .row.split > .grow { max-height: none !important; overflow: visible !important; }
  }
  #ops-ws .hd .clk { font-size: var(--fs-sm); }
  #ops-ws .hd .esc { font-size: var(--fs-sm); color: var(--muted); }
  #ops-ws .hd .esc .ek { display: inline-block; padding: 0 4px; margin-right: 8px; border: 1px solid var(--ink); font-weight: 400; color: var(--ink); }
  #ops-ws .bd { flex: 1; display: flex; min-height: 0; }
  #ops-ws .nav { width: 168px; border-right: 1px solid var(--line); padding: 8px 0; display: flex; flex-direction: column; gap: 0; background: var(--paper); overflow-y: auto; overflow-x: hidden; }
  #ops-ws .nav button { all: unset; cursor: pointer; padding: 4px 12px; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--muted); overflow-wrap: anywhere; display: flex; align-items: baseline; padding-right: 8px; }
  #ops-ws .nav button:hover { background: var(--line); }
  #ops-ws .nav button.on { box-shadow: inset 3px 0 0 var(--accent); color: var(--ink); font-weight: 700; }
  #ops-ws .main { flex: 1; min-width: 0; overflow: auto; padding: 12px 16px 16px; }
  #ops-ws .mcol { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  #ops-ws .mcol > .main { min-height: 0; }
  #ops-ws .crumbs { display: flex; align-items: baseline; gap: 6px; padding: 2px 16px; min-width: 0; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--muted); white-space: nowrap; overflow: hidden; border-bottom: 1px solid var(--line); }
  #ops-ws .crumbs:empty { display: none; }
  #ops-ws .crumbs button.cb { all: unset; cursor: pointer; color: var(--muted); border-bottom: 1px dotted currentColor; overflow: hidden; text-overflow: ellipsis; max-width: 30ch; flex: 0 1 auto; }
  #ops-ws .crumbs button.cb.back { flex: none; color: var(--ink); }
  #ops-ws .crumbs .cur { overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
  #ops-ws .crumbs button.cb:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  /* Note: G21.6 (T3): the browser default makes these bold; one reset, the only bold left is [data-strong] and the listed selectors. */
  #ops-ws b, #ops-ws strong, #ops-ws th, #ops-ws h3, #ops-ws h4, #ops-ws summary { font-weight: 400; }
  #ops-ws [data-strong] { font-weight: 700; }
  #ops-ws h3, #ops-ws h4 { margin: 8px 0 4px; font-size: var(--fs); line-height: var(--lh); color: var(--ink); overflow-wrap: anywhere; }
  #ops-ws .card { background: var(--paper); border: 1px solid var(--line); padding: 8px 12px; margin-bottom: 8px; }
  #ops-ws table { border-collapse: collapse; width: 100%; }
  #ops-ws th { text-align: left; font-size: var(--fs-sm); color: var(--muted); padding: 2px 8px 2px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
  #ops-ws td { padding: 2px 8px 2px 0; border-bottom: 1px solid var(--line); vertical-align: top; font-size: var(--fs); line-height: var(--lh); overflow-wrap: anywhere; }
  #ops-ws code, #ops-ws pre { font-family: var(--mono, monospace); font-size: var(--fs-sm); line-height: var(--lh-sm); }
  #ops-ws pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  #ops-ws .dim { color: var(--muted); }
  #ops-ws .q-stale { color: var(--muted); }
  #ops-ws .row { display: flex; gap: 12px; align-items: flex-start; }
  #ops-ws .grow { flex: 1; min-width: 0; }
  #ops-ws button.b { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, sans-serif); padding: 4px 8px; background: var(--paper); color: var(--ink); border: 1px solid var(--ink); border-radius: 0; cursor: pointer; }
  #ops-ws button.b:hover { box-shadow: inset 3px 0 0 var(--accent); }
  #ops-ws button.b.pri { box-shadow: inset 3px 0 0 var(--accent); }
  #ops-ws button.b:disabled { color: var(--muted); border-color: var(--line); cursor: default; box-shadow: none; }
  #ops-ws input[type=text], #ops-ws input[type=number], #ops-ws select { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 6px; border: 1px solid var(--ink); border-radius: 0; background: var(--paper); color: var(--ink); }
  #ops-ws input:focus, #ops-ws select:focus, #ops-ws textarea:focus { outline: none; border-color: var(--accent); }
  #ops-ws .lst { border: 1px solid var(--line); background: var(--paper); }
  #ops-ws .lst .it { padding: 4px 8px; border-bottom: 1px solid var(--line); cursor: pointer; overflow-wrap: anywhere; }
  #ops-ws .lst .it:hover { background: var(--line); }
  #ops-ws .lst .it.on { box-shadow: inset 3px 0 0 var(--accent); background: var(--line); }
  #ops-ws .tag { margin-left: 8px; }
  #ops-ws .unavail, #ops-tablet .unavail { padding: 32px; text-align: center; color: var(--muted); }
  #ops-ws .term { background: var(--paper); border: 1px solid var(--line); padding: 4px 8px; height: 152px; overflow: auto; font: 400 var(--fs-sm)/var(--lh-sm) var(--mono, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
  #ops-ws .prompt { display: flex; gap: 8px; margin-top: 4px; } #ops-ws .prompt input { flex: 1; }
  #ops-ws .ed { display: flex; gap: 8px; min-height: 0; }
  #ops-ws .code, #ops-tablet .code { position: relative; flex: 1; min-width: 0; border: 1px solid var(--line); background: var(--paper); display: flex; height: max(170px, calc(89vh - 292px)); }
  #ops-ws .code.ro, #ops-tablet .code.ro { background: var(--paper); border-style: dashed; }
  #ops-ws .gut, #ops-tablet .gut { width: 34px; flex: none; overflow: hidden; background: var(--paper); border-right: 1px solid var(--line); color: var(--muted); font: 400 var(--fs-sm)/17px var(--mono, monospace); text-align: right; padding: 6px 4px 6px 0; white-space: pre; user-select: none; -webkit-user-select: none; }
  #ops-ws .gut .s, #ops-tablet .gut .s { color: var(--ink); }
  #ops-ws .gut .x, #ops-tablet .gut .x { color: var(--ink); }
  #ops-ws .cw, #ops-tablet .cw { position: relative; flex: 1; min-width: 0; overflow: hidden; }
  #ops-ws .cw pre, #ops-tablet .cw pre, #ops-ws .cw textarea, #ops-tablet .cw textarea { position: absolute; inset: 0; margin: 0; padding: 6px 8px; font: 400 var(--fs-sm)/17px var(--mono, monospace); white-space: pre; overflow: auto; tab-size: 2; border: 0; }
  #ops-ws .cw pre, #ops-tablet .cw pre { color: var(--ink); pointer-events: none; overflow: hidden; }
  #ops-ws .cw textarea, #ops-tablet .cw textarea { background: transparent; color: transparent; caret-color: var(--ink); resize: none; outline: none; }
  #ops-ws .cw textarea::selection, #ops-tablet .cw textarea::selection { background: var(--line); color: transparent; }
  #ops-ws .kw, #ops-tablet .kw { font-weight: 400; } #ops-ws .num, #ops-tablet .num, #ops-ws .cm, #ops-tablet .cm { color: var(--muted); }
  #ops-ws .og-measure, #ops-tablet .og-measure { position: absolute; visibility: hidden; white-space: pre; }
  #ops-ws .qf, #ops-tablet .qf { background: var(--line); border-bottom: 1px solid var(--accent); }
  #ops-ws .qlayer, #ops-tablet .qlayer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  #ops-ws .qin, #ops-tablet .qin { position: absolute; height: 17px; display: flex; align-items: stretch; pointer-events: auto; background: var(--paper); border-bottom: 1px solid var(--accent); font: 400 var(--fs-sm)/17px var(--mono, monospace); box-shadow: 0 0 0 1px var(--line); }
  #ops-ws .qin input, #ops-tablet .qin input { height: 17px; border: 0; padding: 0 2px; background: transparent; font: 400 var(--fs-sm)/17px var(--mono, monospace); text-align: right; min-width: 3ch; }
  #ops-ws .qin select, #ops-tablet .qin select { height: 17px; border: 0; border-left: 1px solid var(--line); padding: 0 1px; background: transparent; font: 400 var(--fs-sm)/17px var(--mono, monospace); color: var(--muted); }
  #ops-ws .qin.ro, #ops-tablet .qin.ro { background: var(--line); box-shadow: none; }
  #ops-ws .qin.ro .n, #ops-tablet .qin.ro .n { padding: 0 2px; } #ops-ws .qin.ro .u, #ops-tablet .qin.ro .u { padding: 0 3px; color: var(--muted); border-left: 1px solid var(--line); }
  #ops-ws .chiprow > button.chip { flex: none; white-space: nowrap; }
  #ops-ws button.chip { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 8px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); border-radius: 0; cursor: pointer; }
  #ops-ws button.chip.on { box-shadow: inset 0 -2px 0 var(--accent); }
  #ops-ws .diag { padding: 4px 8px; border-left: 3px solid var(--ink); background: var(--paper); margin: 4px 0; cursor: pointer; line-height: var(--lh); overflow-wrap: anywhere; }
  #ops-ws .diag.ok { border-left-color: var(--line); cursor: default; }
  #ops-ws .dark { position: absolute; inset: 0; background: var(--ink); color: var(--paper); display: flex; align-items: center; justify-content: center; font: 400 var(--fs-sm) var(--font, system-ui, sans-serif); z-index: 6; }
  /* G20 documentation surface: same tokens as every terminal view, headings are bold 16, body column 80ch. */
  #ops-ws .doc-surface, #ops-ws .doc-surface * { font-family: var(--font, system-ui, sans-serif); }
  #ops-ws .doc-surface { text-align: left; }
  #ops-ws .doc-surface .view-title, #ops-ws .doc-surface h1, #ops-ws .doc-surface h2, #ops-ws .doc-surface h3, #ops-ws .doc-surface h4 { font-size: var(--fs); line-height: var(--lh); margin: 12px 0 4px; }
  #ops-ws .doc-surface .view-title, #ops-ws .doc-surface h1, #ops-ws .doc-surface h2 { font-weight: 700; }
  #ops-ws .doc-surface .meta, #ops-ws .doc-surface .dim { font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--muted); }
  #ops-ws .doc-surface .body { max-width: 80ch; white-space: normal; margin: 4px 0 8px; }
  #ops-ws .doc-surface .og-row > .body { max-width: none; margin: 0; }
  #ops-ws .doc-surface pre, #ops-ws .doc-surface code { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 100%; font-family: var(--mono, monospace); font-size: var(--fs-sm); }
  #ops-ws .doc-surface .doc-page { container: docpage / inline-size; }
  #ops-ws .doc-surface .doc-page .sec { margin: 0; }
  #ops-ws .doc-surface .doc-table { width: 100%; max-width: 100%; table-layout: auto; margin: 4px 0 12px; border-collapse: collapse; }
  #ops-ws .doc-surface .doc-table th { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); padding: 4px 12px 4px 0; text-align: left; overflow-wrap: break-word; }
  #ops-ws .doc-surface .doc-table td { line-height: var(--lh); padding: 4px 12px 4px 0; vertical-align: top; border-bottom: 1px solid var(--line); overflow-wrap: break-word; }
  #ops-ws .doc-surface .kv-table td.key { width: 28%; font-size: var(--fs-sm); color: var(--muted); }
  #ops-ws .doc-surface .doc-steps, #ops-ws .doc-surface .doc-list, #ops-ws .doc-surface .doc-errors { max-width: 80ch; margin: 4px 0 8px; padding-left: 1.6em; }
  #ops-ws .doc-surface .doc-steps li, #ops-ws .doc-surface .doc-list li, #ops-ws .doc-surface .doc-errors li { padding: 0 0 4px 4px; }
  #ops-ws .doc-surface .doc-example { margin: 4px 0 12px; border: 1px solid var(--line); background: var(--paper); }
  #ops-ws .doc-surface .ex-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--line); }
  #ops-ws .doc-surface .ex-src { padding: 4px 8px; }
  #ops-ws .doc-surface .ex-src .ln { display: grid; grid-template-columns: 3ch 1fr; gap: 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.5em; }
  #ops-ws .doc-surface .ex-src .ln::before { content: attr(data-n); color: var(--muted); text-align: right; user-select: none; -webkit-user-select: none; font-size: var(--fs-sm); }
  #ops-ws .doc-surface .doc-figure { margin: 8px 0 12px; }
  #ops-ws .doc-surface .fig-title { margin-bottom: 4px; }
  #ops-ws .doc-surface .fig-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin: 4px 0 8px; }
  #ops-ws .doc-surface .fig-group { border: 1px solid var(--ink); padding: 4px 8px 8px; background: var(--paper); }
  #ops-ws .doc-surface .fig-label { font-size: var(--fs-sm); color: var(--muted); margin-bottom: 4px; }
  #ops-ws .doc-surface .fig-node { border: 1px solid var(--line); border-left: 3px solid var(--accent); padding: 2px 8px; margin: 4px 0; background: var(--paper); }
  #ops-ws .doc-surface .doc-method { margin: 8px 0 12px; padding-left: 8px; border-left: 2px solid var(--line); }
  #ops-ws .doc-surface .doc-more > summary { cursor: pointer; margin: 12px 0 4px; }
  #ops-ws .doc-surface .error-entry { margin-bottom: 12px; }
  #ops-ws .doc-surface .error-field h4 { margin: 8px 0 0; font-size: var(--fs-sm); color: var(--muted); }
  #ops-ws .doc-surface .focus { box-shadow: inset 3px 0 0 var(--accent); padding-left: 8px; background: var(--line); }
  #ops-ws .doc-surface .doc-bar { flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
  #ops-ws .doc-surface .doc-bar input { flex: 1 1 280px; max-width: 560px; font-size: var(--fs); padding: 4px 8px; }
  #ops-ws .doc-surface .ref-id { line-height: var(--lh); overflow-wrap: anywhere; }
  #ops-ws .doc-surface .lst { max-width: 100%; }
  @container docpage (max-width: 560px) {
    #ops-ws .doc-surface .doc-table thead { display: none; }
    #ops-ws .doc-surface .doc-table, #ops-ws .doc-surface .doc-table tbody, #ops-ws .doc-surface .doc-table tr, #ops-ws .doc-surface .doc-table td { display: block; width: 100%; }
    #ops-ws .doc-surface .doc-table tr { padding: 4px 0; border-bottom: 1px solid var(--line); }
    #ops-ws .doc-surface .doc-table td { border: 0; padding: 0; }
    #ops-ws .doc-surface .doc-table td[data-label]::before { content: attr(data-label); display: block; font-size: var(--fs-sm); color: var(--muted); }
    #ops-ws .doc-surface .kv-table td.key { width: 100%; }
  }
  #ops-ws .kv td:first-child { width: 150px; color: var(--muted); font-size: var(--fs-sm); }
  #ops-ws .edstate { font-size: var(--fs-sm); overflow-wrap: anywhere; }
  #ops-ws .edstate.st-inst { color: var(--muted); }
  #ops-ws .cons { margin: 4px 0; padding: 4px 8px; border-left: 3px solid var(--line); background: var(--paper); line-height: var(--lh); overflow-wrap: anywhere; }
  #ops-ws pre.rec { font-family: var(--mono, monospace); font-size: var(--fs-sm); overflow-wrap: anywhere; white-space: pre-wrap; margin: 0; padding: 4px 8px; background: var(--paper); border: 1px solid var(--line); }
  #ops-ws .kc { display: inline-block; min-width: 19px; padding: 0 4px; margin-right: 8px; border: 1px solid var(--ink); border-bottom-width: 2px; font: 400 var(--fs-sm)/17px var(--font, system-ui, sans-serif); text-align: center; color: var(--ink); background: var(--paper); }
  #ops-ws button.b .kc { margin: 0 8px 0 -4px; }
  #ops-ws button.b:disabled .kc { border-color: var(--line); color: var(--muted); }
  #ops-ws button.armed, #ops-ws button.b.armed { box-shadow: 0 0 0 2px var(--accent); }
  #ops-ws .armed .kc, #ops-ws .kc.armed { background: var(--ink); border-color: var(--ink); color: var(--paper); animation: skarm 0.5s steps(1, end) infinite; }
  @keyframes skarm { 50% { background: var(--paper); color: var(--ink); } }
  #ops-ws .sk { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; padding: 4px 12px; border-top: 1px solid var(--ink); background: var(--line); color: var(--ink); font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); }
  #ops-ws .sk .mode { flex: none; padding: 0 8px; min-width: 44px; text-align: center; font-weight: 700; color: var(--paper); background: var(--ink); }
  #ops-ws .sk .mode.edit { box-shadow: inset 0 -3px 0 var(--accent); }
  #ops-ws .sk .k { white-space: nowrap; display: inline-flex; align-items: center; }
  #ops-ws .sk .k .kc { margin-right: 4px; }
  #ops-ws .sk .k.off { color: var(--muted); } #ops-ws .sk .k.off .kc { color: var(--muted); border-color: var(--line); background: transparent; }
  #ops-ws .sk .k.vk .kc { border-style: dashed; }
  #ops-ws .sk .sep { width: 1px; align-self: stretch; background: var(--ink); }
  #ops-ws .sk .msg { flex-basis: 100%; overflow-wrap: anywhere; }
  #ops-ws .sk .msg:empty { display: none; }
  #ops-ws .kmap { position: absolute; right: 16px; bottom: 44px; z-index: 5; max-height: calc(100% - 120px); overflow: auto; width: min(560px, calc(100% - 32px)); background: var(--paper); border: 1px solid var(--ink); padding: 8px 12px; }
  #ops-ws .kmap h4 { margin: 8px 0 0; font-size: var(--fs-sm); color: var(--muted); }
  #ops-ws .kmap table td { padding: 0 8px 0 0; border: 0; vertical-align: top; }
  #ops-ws .kmap table td:first-child { white-space: nowrap; width: 1%; }
  #ops-ws [data-sec].secon { box-shadow: inset 3px 0 0 var(--accent); padding-left: 8px; background: var(--line); }
  #ops-ws .code[data-pane]:focus, #ops-tablet .code[data-pane]:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent); }
  #ops-ws button.ref { all: unset; cursor: pointer; font: inherit; font-weight: 400; border-bottom: 1px dotted currentColor; overflow-wrap: anywhere; }
  #ops-ws [data-item] { outline: none; }
  #ops-ws .nav button:focus-visible, #ops-ws button.b:focus-visible, #ops-ws button.chip:focus-visible, #ops-ws button.ref:focus-visible,
  #ops-ws [data-item]:focus-visible, #ops-ws [data-scroll]:focus-visible, #ops-ws textarea[readonly]:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  #ops-ws button.ref:focus-visible { outline-offset: 1px; background: var(--line); }
  #ops-ws .nav button:focus-visible { background: var(--line); }
  #ops-ws tr[data-item]:focus-visible td { background: var(--line); }
  #ops-ws input:focus, #ops-ws select:focus { box-shadow: 0 0 0 1px var(--accent); }
  #ops-ws .code:focus-within, #ops-tablet .code:focus-within { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  #ops-ws .qin:focus-within, #ops-tablet .qin:focus-within { box-shadow: 0 0 0 2px var(--accent); background: var(--paper); z-index: 1; }
  #ops-ws .qin input:focus, #ops-tablet .qin input:focus, #ops-ws .qin select:focus, #ops-tablet .qin select:focus { box-shadow: none; background: var(--line); }
  #ops-ws tr .pid { display: none; } #ops-ws tr:focus .pid { display: inline; }
  /* Attention: caution and warning strip colours are IEC C&W annunciator meanings and are exempt from the terminal tokens (G20.1). */
  #ops-ws .cws { display: none; align-items: center; gap: 8px; padding: 2px 16px; font: 700 var(--fs-sm) var(--font, sans-serif); border: 0; border-bottom: 1px solid var(--line); text-align: left; width: 100%; }
  #ops-ws .cws.on { display: flex; }
  #ops-ws button.cws { cursor: pointer; }
  #ops-ws .cws .n { margin-left: auto; font-weight: 400; opacity: 0.85; }
  #ops-ws .cws > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  #ops-ws .cws > .n { flex: 0 0 auto; }
  @media (max-width: 1000px) { #ops-ws .cws .khint { display: none; } }
  #ops-ws .cw-emergency { background: #d93a2b; color: #fff; } #ops-ws .cw-warning { background: #f08c00; color: #1b2127; } #ops-ws .cw-caution { background: #f2cf1d; color: #1b2127; }
  #ops-ws .cws.flash { animation: cwblink 1s steps(1, end) infinite; }
  @keyframes cwblink { 50% { background: #fff; color: #1b2127; } }
  #ops-ws .cwlamp { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
  #ops-ws .cwlamp.l-emergency { background: #d93a2b; } #ops-ws .cwlamp.l-warning { background: #f08c00; } #ops-ws .cwlamp.l-caution { background: #e0bd12; }
  #ops-ws .cwlamp.flash { animation: cwlamp 1s steps(1, end) infinite; }
  @keyframes cwlamp { 50% { opacity: 0.15; } }
  `;

  // ------------------------------------------------------------ workspace state
  const ui = { open: null, view: null, root: null, main: null, nav: null, openedAt: 0, lastRefresh: 0, renderAt: null, dirty: false, nRender: 0, buffers: new Map(), read: new Set(), sel: {}, termLog: new Map(), hist: new Map(), wasDark: false, armed: null, armT: 0, kmap: null, skSig: null, msg: '', msgT: 0 };
  OPS.ui = {
    open: (id) => openConsole(id),
    close: () => closeConsole(),
    current: () => ui.open,
    // Note: test hook: number of view renders so far (guided-render-rate-check).
    renderCount: () => ui.nRender,
    // Note: test hook: one live refresh of the open view (the 1 Hz path, full=false) for the in-place patch checks.
    refresh: (full) => { if (ui.open) renderView(!!full); },
    view: () => ui.view,
    setView: (v) => { if (ui.open) switchView(v); },
    mode: () => (ui.open ? (editMode() ? 'EDIT' : 'CMD') : null),
    softKeys: () => (ui.open ? softKeys().map((x) => ({ k: x.k, label: x.label, on: x.on, arm: !!x.arm })) : []),
    armed: () => (ui.armed ? ui.armed.k : null),
    terminals: () => [...TS.values()].map(({ t }) => ({ id: t.id, role: t.role, label: t.label, area: t.area, room: t.room, pos: t.pos, normal: t.normal, stand: t.stand, look: t.look, screen: t.screen, alive: OPS.term.alive(t.id), placed: !!t.pos, wallClear: t.wallClear })),
    buffers: () => Object.fromEntries(ui.buffers),
    placeDebug: () => placeDbg,
    // Note: test hook: renders one view of one terminal into a detached element (Node render smokes with scripts/lib/dom-stub.cjs).
    renderDetached: (id, view, full = true) => { const t = OPS.term.get(id); if (!t || !RENDER[view]) return null; const main = el('div', { class: 'main' }); RENDER[view](main, t, full); return main; },
    // Note: test hook: renders one manual page into a detached element (guided-docs-render-all-check, strict stub DOM).
    renderManualDetached: (d, focus) => renderManual(d, focus),
    sel: (id) => S(id),
    views: (id) => { const t = OPS.term.get(id); return t ? (VIEWS[t.role] || []).map((v) => v[0]) : []; },
    // Note: test hooks (guided-tab-distinct-check): the ui save part, and the tab labels of a terminal as [view, label].
    part: () => UI_PART,
    viewLabels: (id) => { const t = OPS.term.get(id); return t ? (VIEWS[t.role] || []).map((v) => [v[0], v[1]]) : []; },
    // Note: test hooks for the trail (guided-nav-check): follow an id, Back, Up, a crumb, the trail labels and the crumb row text.
    nav: { go: (id) => (ui.open ? navGo(id) : false), drill: (k, patch) => (ui.open ? drill(k, patch || null) : false), back: () => (ui.open ? navBack() : false), up: () => (ui.open ? navUp() : false), to: (i) => (ui.open ? navTo(i) : false), trail: () => (ui.open ? trailOf(ui.open).map((p) => p.label) : []), crumbs: () => (ui.crumbs ? ui.crumbs.textContent : ''), crumbRow: () => ui.crumbs || null, main: () => ui.main || null, navText: () => (ui.nav ? ui.nav.textContent : '') },
  };

  // Note: the ui part of a save: editor buffers, the last view per terminal and the read marks of the record lists.
  const UI_PART = {
    save: () => ({ buffers: Object.fromEntries(ui.buffers), read: [...ui.read], views: Object.fromEntries(Object.entries(ui.sel).filter(([, v]) => v && v.view && v.view !== 'ref').map(([k, v]) => [k, v.view])) }),
    load(d) {
      ui.buffers = new Map(Object.entries((d && d.buffers) || {}));
      ui.read = new Set(Array.isArray(d && d.read) ? d.read : []);
      // Note: the last view of each terminal survives save and reload.
      for (const [k, v] of Object.entries((d && d.views) || {})) (ui.sel[k] || (ui.sel[k] = {})).view = v;
    },
  };
  const VIEWS = {
    ops: [['overview', 'Subsystems'], ['work', 'Work'], ['runs', 'Traces'], ['diag', 'Diagnostics'], ['contacts', 'Contact windows'], ['docindex', 'Documentation index'], ['outcome', 'Conclusions'], ['programs', 'Programs'], ['records', 'Records'], ['cw', 'Caution & warning'], ['controls', 'Controls']],
    prog: [['editor', 'Programs'], ['work', 'Work'], ['runs', 'Traces'], ['readings', 'Readings'], ['diag', 'Diagnostics'], ['inspect', 'Inspect'], ['controls', 'Controls']],
    doc: [['search', 'Search'], ['manuals', 'Manuals held'], ['errors', 'Error catalogue']],
    stores: [['stock', 'Stock catalogue'], ['records', 'Store records']],
    info: [['records', 'Records'], ['notices', 'Notices & schedules'], ['controls', 'Controls']],
    panel: [['panel', 'Local panel']],
  };
  VIEWS.altops = VIEWS.ops;

  function buildRoot() {
    if (ui.root) return;
    const st = document.createElement('style');
    st.id = 'ops-ui-css';
    st.textContent = (OPS.grid ? OPS.grid.css : '') + CSS;
    document.head.appendChild(st);
    ui.root = el('div', { id: 'ops-ws', class: 'ops-console', 'data-ops-console': '', 'data-ref-host': 'console', tabindex: '-1', role: 'dialog', 'aria-label': 'Console workspace' });
    document.body.appendChild(ui.root);
    // Note: capture phase on window runs before 07-input's listeners, so console typing never reaches game keys or the pause menu.
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keyup', (e) => { if (ui.open && !ui.root.contains(e.target)) e.stopPropagation(); }, true);
    // Note: keys typed inside the workspace reach their field first, then stop at the root (07-input listens on window).
    ui.root.addEventListener('keydown', onKeyRoot);
    ui.root.addEventListener('keyup', (e) => { if (ui.open) e.stopPropagation(); });
    // Note: a mouse click on an armed control arms it like its key; any other click disarms.
    ui.root.addEventListener('click', onClickArm, true);
    // Note: the soft-key bar follows focus (CMD / EDIT mode and the field's own keys).
    ui.root.addEventListener('focusin', queueSoftKeys);
    ui.root.addEventListener('focusout', queueSoftKeys);
    window.addEventListener('mousedown', (e) => { if (ui.open && e.target && e.target.id === 'c') { e.stopPropagation(); e.preventDefault(); } }, true);
    window.addEventListener('wheel', (e) => { if (ui.open && !ui.root.contains(e.target)) e.stopPropagation(); }, true);
  }
  // Note: industrial command mode: CMD (focus off text fields, plain keys are commands) and EDIT (a field has focus, keys type).
  // Note: F-keys and every Ctrl/Alt/Meta chord are left to the browser (never preventDefault); the game never sees console keys.
  const MOD_ONLY = /^(Shift|Control|Alt|AltGraph|Meta|CapsLock|OS|Fn)$/;
  const FKEY = /^F\d{1,2}$/;
  function onKeyCapture(e) {
    if (!ui.open) return;
    if (H.app && H.app.paused) return;
    const k = e.key || '', inside = ui.root.contains(e.target);
    if (k === 'Escape' || e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); escKey(); return; }
    if (FKEY.test(k) || e.ctrlKey || e.metaKey || e.altKey || MOD_ONLY.test(k)) {
      if (!inside) e.stopPropagation();
      if (!MOD_ONLY.test(k)) disarm();
      return;
    }
    if (ui.armed && !(k.length === 1 && k.toLowerCase() === ui.armed.k)) disarm();
    if (ui.kmap && k !== '?') closeKmap();
    if (!inside) {
      e.stopPropagation();
      // Note: focus fell out of the workspace (a rebuilt control): bring it back, then treat the key as a command.
      focusDefault();
    }
    if (!OPS.term.alive(ui.open)) { e.preventDefault(); e.stopPropagation(); return; }
    if (editMode()) return;
    if (cmdKey(e)) { e.preventDefault(); e.stopPropagation(); }
    else if (!inside) e.preventDefault();
  }
  function onKeyRoot(e) {
    if (!ui.open) return;
    e.stopPropagation();
    const tgt = e.target, tg = tgt && tgt.tagName;
    if (e.ctrlKey || e.altKey || e.metaKey || FKEY.test(e.key || '')) return;
    if (!isEditable(tgt)) {
      // Note: CMD keys were handled in the capture phase; Space and arrows must not scroll the page behind.
      if (tg !== 'BUTTON' && !(tgt && tgt.hasAttribute && tgt.hasAttribute('data-scroll')) && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
      return;
    }
    if (tg === 'TEXTAREA' && e.key === 'Tab') {
      e.preventDefault();
      const ta = tgt, a = ta.selectionStart, b = ta.selectionEnd;
      if (!e.shiftKey) ta.setRangeText('  ', a, b, 'end');
      else {
        // Note: Shift+Tab outdents the caret's line(s) by up to two spaces.
        const v = ta.value, ls = v.lastIndexOf('\n', a - 1) + 1;
        let le = v.indexOf('\n', Math.max(a, b - 1)); if (le < 0) le = v.length;
        const blk = v.slice(ls, le).split('\n').map((l) => l.replace(/^ {1,2}/, '')).join('\n');
        const cut = v.slice(ls, le).length - blk.length;
        ta.setRangeText(blk, ls, le, 'preserve');
        ta.setSelectionRange(Math.max(ls, a - Math.min(2, cut)), Math.max(ls, b - cut));
      }
      ta.dispatchEvent(new Event('input'));
      return;
    }
    // Note: in EDIT mode Tab and Shift+Tab move between fields and wrap inside the workspace.
    if (e.key === 'Tab') {
      const tb = tabbables(), i = tb.indexOf(tgt);
      if (tb.length && ((!e.shiftKey && i === tb.length - 1) || (e.shiftKey && i === 0))) { e.preventDefault(); focusEl(tb[e.shiftKey ? tb.length - 1 : 0]); }
      return;
    }
    // Note: a search or filter field: Down moves into the results, Enter (after the search ran) returns to CMD mode on the results.
    if (tg === 'INPUT' && tgt.hasAttribute('data-results') && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      e.preventDefault();
      const r = listEntry(ui.main);
      if (r && visible(r)) focusEl(r); else if (e.key === 'Enter') toCmd();
    }
  }
  const isEditable = (a) => !!a && (a.tagName === 'SELECT' || (a.tagName === 'TEXTAREA' && !a.readOnly) || (a.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file)$/i.test(a.type || '')) || !!a.isContentEditable);
  function editMode() { const a = document.activeElement; return !!(a && ui.root && ui.root.contains(a) && isEditable(a)); }
  // Note: Esc is staged: key map, then an armed control, then EDIT → CMD (nothing lost), and only in CMD mode it leaves the console.
  function escKey() {
    if (ui.kmap) { closeKmap(); return; }
    if (ui.armed) { disarm(); flash('disarmed'); return; }
    if (editMode()) { toCmd(); return; }
    closeConsole();
  }
  function cmdHome(a) {
    const pane = a && a.closest && a.closest('.code') && ui.root.querySelector('.code[data-pane]');
    if (pane && visible(pane)) return pane;
    if (a && a.getAttribute && a.getAttribute('data-fk') === 'lookup') { const o = ui.main && ui.main.querySelector('.term'); if (o) return o; }
    const le = listEntry(ui.main);
    if (le && visible(le)) return le;
    const scope = a && a.closest && a.closest('[data-region]');
    return (scope && tabbables(scope).find((x) => !isEditable(x))) || (ui.main && tabbables(ui.main).find((x) => !isEditable(x))) || ui.main;
  }
  function toCmd() {
    const home = cmdHome(document.activeElement);
    if (!home || !focusEl(home, false)) safe(() => ui.root.focus({ preventScroll: true }));
    drawSoftKeys();
  }
  function openConsole(id) {
    const v = TS.get(id);
    if (!v) { H.warn('ops-ui: unknown terminal ' + id); return false; }
    if (!OPS.term.alive(id)) return false;
    buildRoot();
    if (ui.open && ui.open !== id) closeConsole();
    ui.open = id;
    ui.openedAt = performance.now();
    if (!ui.sel[id]) ui.sel[id] = {};
    const t = v.t;
    // Note: a programming terminal opens on Work the first time; later openings restore the player's last view (spec G2).
    // Note: the reference card is a drill target only; a console never opens on it.
    if (ui.sel[id].view === 'ref') ui.sel[id].view = null;
    ui.view = ui.sel[id].view || (t.role === 'prog' && VIEWS.prog.some((v) => v[0] === 'work') ? 'work' : VIEWS[t.role][0][0]);
    H.app.console = id;
    if (H.input) {
      if (H.input.capture) safe(() => H.input.capture(true));
      H.input.clear();
      H.input.exitLock();
    }
    // Note: face the console so the enlarged view sits in front of its physical screen.
    if (t.look && H.player && H.player.setLook && H.player.grounded !== false) safe(() => H.player.setLook(t.look[0], t.look[1]));
    document.body.classList.add('ops-console');
    renderShell();
    // Note: keyboard-only use: opening focuses the view's first sensible control.
    focusDefault(true);
    H.events.emit('ops-console', { open: true, id });
    return true;
  }
  function closeConsole() {
    if (!ui.open) return;
    const id = ui.open;
    stashEditor();
    ui.open = null;
    H.app.console = null;
    if (H.input) { if (H.input.capture) safe(() => H.input.capture(false)); H.input.clear(); }
    document.body.classList.remove('ops-console');
    if (document.activeElement && ui.root.contains(document.activeElement)) document.activeElement.blur();
    ui.root.innerHTML = '';
    H.events.emit('ops-console', { open: false, id });
  }

  function renderShell() {
    const id = ui.open, t = OPS.term.get(id);
    stashEditor();
    ui.root.innerHTML = '';
    const clk = el('span', { class: 'clk' }, fmtT(OPS.clock.t));
    const conn = el('span', { class: 'sub' });
    ui.clk = clk; ui.conn = conn;
    // Note: two-line header (identity left, status right) so nothing truncates at 960 px.
    ui.root.appendChild(el('div', { class: 'hd' },
      el('div', { class: 'who' }, el('span', { class: 'tl' }, t.label), el('span', { class: 'sub' }, (t.room ? t.room + ' · ' : '') + (t.area || '') + ' · ' + t.id)),
      el('div', { class: 'st' }, el('div', { class: 'row2' }, clk, el('span', { class: 'esc' }, el('span', { class: 'ek' }, 'Esc'), el('span', { class: 'lv' }, 'Leave console'))), conn)));
    const nav = el('div', { class: 'nav', 'data-list': '', role: 'tablist', 'aria-label': 'Views' });
    // Note: each view carries its digit key cap (1–9 in CMD mode).
    (VIEWS[t.role] || []).forEach(([k, label], i) => nav.appendChild(el('button', { class: k === ui.view ? 'on' : '', 'data-view': k, 'data-item': '', role: 'tab', 'aria-selected': k === ui.view ? 'true' : 'false', 'aria-keyshortcuts': String(i + 1), onclick: () => switchView(k) }, el('span', { class: 'kc' }, String(i + 1)), label)));
    // Note: main scrolls by keyboard (arrows, PgUp/PgDn) when focused on its own.
    const main = el('div', { class: 'main' + (t.role === 'doc' || ui.view === 'docindex' ? ' doc-surface' : ''), tabindex: '0', 'data-scroll': '', 'data-keep': 'main' });
    // Note: soft-key bar along the bottom (SCADA/HMI style): mode indicator, the view's letter keys, then movement keys.
    const sk = el('div', { class: 'sk', role: 'toolbar', 'aria-label': 'Soft keys' });
    ui.main = main; ui.nav = nav; ui.sk = sk; ui.skSig = null; ui.kmap = null;
    // Note: C&W repeater strip (90-ops-cw): the most severe annunciated alarm on every console; at Ops / Alt Ops it opens the Caution & warning view.
    const cwOps = (VIEWS[t.role] || []).some((v) => v[0] === 'cw');
    ui.cws = cwOps ? el('button', { class: 'cws', type: 'button', 'data-fk': 'cw-strip', 'aria-live': 'polite', onclick: () => switchView('cw') }) : el('div', { class: 'cws', role: 'status', 'aria-live': 'polite' });
    ui.cwSig = null;
    ui.root.appendChild(ui.cws);
    updateCwStrip();
    gridHost();
    ui.crumbs = crumbRow(t);
    ui.root.appendChild(el('div', { class: 'bd' }, nav, el('div', { class: 'mcol' }, ui.crumbs, main)));
    ui.root.appendChild(sk);
    renderView(true);
    roveAll();
    drawSoftKeys();
  }
  function header() {
    if (!ui.clk) return;
    ui.clk.textContent = fmtT(OPS.clock.t);
    const t = OPS.term.get(ui.open);
    const net = safe(() => OPS.net.edges.filter((e) => e.a === t.node || e.b === t.node).some((e) => OPS.net.usable(e)), true);
    ui.conn.textContent = net ? 'network · connected' : 'network · no path';
    ui.conn.className = net ? 'sub' : 'sub bad';
  }
  const realNow = () => (H.time && H.time.real) || 0;
  function renderView(full) {
    ui.nRender++; ui.dirty = false; ui.renderAt = realNow();
    const t = OPS.term.get(ui.open);
    if (ui.main) ui.main.classList.toggle('doc-surface', !!t && (t.role === 'doc' || ui.view === 'docindex'));
    header();
    const fn = RENDER[ui.view];
    if (!fn) { ui.main.innerHTML = ''; ui.main.appendChild(el('div', { class: 'unavail' }, 'View unavailable')); return; }
    try { fn(ui.main, t, full); } catch (e) { H.error('ops-ui view ' + ui.view, e); ui.main.innerHTML = ''; ui.main.appendChild(el('div', { class: 'unavail' }, 'Display fault · ' + e.message)); }
  }
  // Note: shared gate for read completions (worker mode): they update caches only and ask for one coalesced render, at least RENDER_GAP after the last one, full=false so busy() keeps a focused input.
  const RENDER_GAP = 0.5;
  function flushRender() {
    if (!ui.dirty || !ui.open || !ui.main) return false;
    const now = realNow();
    if (ui.renderAt !== null && now - ui.renderAt < RENDER_GAP) return false;
    renderView(false);
    return true;
  }
  function completionRender(id, views) {
    if (ui.open !== id || !views.includes(ui.view) || !ui.main || !ui.main.isConnected) return false;
    ui.dirty = true;
    return flushRender();
  }
  const overviewCache = new Map(), overviewPending = new Set();
  function overviewData(t) {
    const id = t.id, worker = H.simThread;
    if (worker && worker.mode === 'worker' && worker.ready && typeof worker.read === 'function') {
      let cached = overviewCache.get(id) || null;
      if ((!cached || performance.now() - cached.at >= 900) && !overviewPending.has(id)) {
        overviewPending.add(id);
        const read = (path, args) => worker.read(path, args).then((value) => value, () => null);
        const readSnapshot = (path, args) => worker.readSnapshot ? worker.readSnapshot(path, args).catch(() => ({ value: null, sampledAt: null })) : read(path, args).then((value) => ({ value, sampledAt: null }));
        Promise.all([
          read('cw.active', []), read('cw.history', [30]), read('runs.list', [{ limit: 60 }]),
          read('op.list', []), read('robots.jobs', []), readSnapshot('robots.list', []), read('events.history', [{ limit: 200 }]),
        ]).then(async ([active, history, runs, operations, robotJobs, robotSnapshot, events]) => {
          const robots = robotSnapshot && robotSnapshot.value;
          const runList = Array.isArray(runs) ? runs : [];
          const opList = Array.isArray(operations) ? operations : [];
          const eventList = Array.isArray(events) ? events : [];
          const runIds = new Set(runList.map((r) => r.id));
          const scopedOps = opList.filter((op) => op && op.origin && runIds.has(op.origin.run)).sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 30);
          const eventIds = new Set([...runList.filter((r) => r.status === 'running' || r.status === 'waiting').map((r) => r.origin && r.origin.event), ...scopedOps.map((op) => op.origin && op.origin.event)].filter(Boolean));
          const relatedEvents = eventList.filter((e) => eventIds.has(e.id));
          // Note: control records follow the events of the listed runs; no fixed control ids (generality).
          const controlIds = [...new Set(relatedEvents.map((e) => e.origin && e.origin.control).filter(Boolean))].slice(0, 20);
          const controlRows = await Promise.all(controlIds.map((controlId) => read('controls.record', [controlId])));
          const controlRecords = Object.fromEntries(controlIds.map((controlId, i) => [controlId, controlRows[i]]).filter(([, row]) => !!row));
          overviewCache.set(id, {
            active: Array.isArray(active) ? active : null,
            history: Array.isArray(history) ? history : null,
            runs: runList,
            operations: opList,
            robotJobs: Array.isArray(robotJobs) ? robotJobs : null,
            robots: Array.isArray(robots) ? robots : null,
            events: eventList,
            controlRecords,
            sampledAt: robotSnapshot && robotSnapshot.sampledAt,
            sampleSource: 'robots.list · simulation worker',
            at: performance.now(),
          });
        }).finally(() => {
          overviewPending.delete(id);
          completionRender(id, ['overview', 'work', 'runs']);
        });
      }
      return cached;
    }
    const events = OPS.events && OPS.events.history ? safe(() => OPS.events.history({ limit: 200 }), []) || [] : [];
    const runs = OPS.runs && OPS.runs.list ? safe(() => OPS.runs.list({ limit: 60 }), []) || [] : [];
    const operations = OPS.op && OPS.op.list ? safe(() => OPS.op.list(), []) || [] : [];
    const eventIds = new Set(runs.filter((r) => r.status === 'running' || r.status === 'waiting').map((r) => r.origin && r.origin.event).filter(Boolean));
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const controlRecords = {};
    for (const eventId of eventIds) {
      const event = eventMap.get(eventId), controlId = event && event.origin && event.origin.control;
      if (controlId && OPS.controls && OPS.controls.record) controlRecords[controlId] = safe(() => OPS.controls.record(controlId), null);
    }
    return {
      active: OPS.cw && OPS.cw.active ? safe(() => OPS.cw.active(), []) || [] : [],
      history: OPS.cw && OPS.cw.history ? safe(() => OPS.cw.history(30), []) || [] : [],
      runs, operations,
      robotJobs: OPS.robots && OPS.robots.jobs ? safe(() => OPS.robots.jobs(), []) || [] : [],
      robots: OPS.robots && OPS.robots.list ? safe(() => OPS.robots.list(), []) || [] : [],
      events, controlRecords, sampledAt: OPS.clock.t, sampleSource: 'robots.list · main simulation',
      at: performance.now(),
    };
  }
  // Note: live views refresh in place unless the viewer is typing in them.
  function busy() { const a = document.activeElement; return !!(a && ui.root.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')); }

  // ------------------------------------------------------------ keyboard operation (every view usable without a mouse)
  const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';
  const visible = (e) => !!(e && e.isConnected && (e.offsetParent !== null || e.getClientRects().length));
  const tabbables = (scope) => [...(scope || ui.root).querySelectorAll(FOCUSABLE)].filter((x) => x.tabIndex >= 0 && visible(x));
  // Note: stable focus keys let a re-render put focus, caret and scroll back on the same control.
  function fkey(e) {
    if (!e || !e.dataset) return null;
    const d = e.dataset;
    if (d.fk) return 'fk:' + d.fk;
    for (const a of ['view', 'k', 'id', 'prog', 'ctl', 'act', 'ref']) if (d[a] !== undefined) return a + ':' + d[a];
    if (e.tagName === 'BUTTON') return 'btn:' + e.textContent.trim().slice(0, 40);
    if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') return e.tagName + ':' + (e.placeholder || '');
    return null;
  }
  function focusEl(e, reveal = true) {
    if (!e) return false;
    safe(() => e.focus({ preventScroll: true }));
    // Note: a row of a scrolling .og-list is revealed with a margin, so its outline and second line are never cut (RC17-shots-7).
    if (reveal && e !== ui.main) {
      const l = e.closest && e.closest('.og-list');
      if (l && l !== e && OPS.grid && OPS.grid.reveal && l.scrollHeight > l.clientHeight) safe(() => OPS.grid.reveal(l, e));
      else if (e.scrollIntoView) safe(() => e.scrollIntoView({ block: 'nearest' }));
    }
    return document.activeElement === e;
  }
  function snapFocus() {
    const a = document.activeElement;
    const inRoot = !!(a && ui.root && a !== ui.root && ui.root.contains(a));
    const st = { key: inRoot ? fkey(a) : null, lost: !a || a === document.body, sel: null, top: inRoot ? a.scrollTop : 0, scroll: {} };
    if (inRoot && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && typeof a.selectionStart === 'number') st.sel = [a.selectionStart, a.selectionEnd, a.scrollLeft];
    for (const e of ui.root.querySelectorAll('[data-keep]')) if (e.scrollTop || e.scrollLeft) st.scroll[e.dataset.keep] = [e.scrollTop, e.scrollLeft];
    return st;
  }
  function restoreFocus(st) {
    for (const e of ui.root.querySelectorAll('[data-keep]')) { const v = st.scroll[e.dataset.keep]; if (v) { e.scrollTop = v[0]; e.scrollLeft = v[1]; } }
    roveAll();
    const a = document.activeElement;
    if (a && a !== ui.root && ui.root.contains(a)) return;
    const tgt = st.key ? [...ui.root.querySelectorAll(FOCUSABLE + ', [data-item]')].find((e) => fkey(e) === st.key && visible(e)) : null;
    if (tgt) {
      focusEl(tgt, false);
      if (st.sel && typeof tgt.setSelectionRange === 'function') safe(() => { tgt.setSelectionRange(st.sel[0], st.sel[1]); tgt.scrollLeft = st.sel[2]; });
      if (st.top) tgt.scrollTop = st.top;
    } else if (st.key || st.lost) focusDefault();
  }
  // Note: roving tabindex: each list is one Tab stop; the focused, selected or first item carries tabindex 0.
  function listItems(list) { return [...list.querySelectorAll('[data-item]')].filter((x) => x.closest('[data-list]') === list); }
  function roveAll() {
    if (!ui.root) return;
    for (const list of ui.root.querySelectorAll('[data-list]')) {
      const its = listItems(list);
      if (!its.length) continue;
      const pick = its.find((x) => x === document.activeElement) || its.find((x) => x.classList.contains('on')) || its.find((x) => x.getAttribute('tabindex') === '0') || its[0];
      for (const x of its) x.setAttribute('tabindex', x === pick ? '0' : '-1');
    }
  }
  function listEntry(scope) {
    const list = scope && (scope.hasAttribute('data-list') ? scope : scope.querySelector('[data-list]'));
    if (!list) return null;
    const its = listItems(list).filter(visible);
    return its.find((x) => x.getAttribute('tabindex') === '0') || its.find((x) => x.classList.contains('on')) || its[0] || null;
  }
  function focusDefault(opening) {
    if (!ui.open || !ui.root || (H.app && H.app.paused)) return;
    const m = ui.main;
    // Note: a console always opens (and switches views) in CMD mode: never on a text field.
    const af = m && [...m.querySelectorAll('[data-autofocus]')].find((e) => !isEditable(e));
    const pick = (m && [af, listEntry(m), tabbables(m).find((e) => !isEditable(e))].find((e) => e && visible(e))) || m || (ui.nav && ui.nav.querySelector('button.on'));
    // Note: an opening view starts at its top (the first list entry used to scroll the Active faults heading away); only an explicit autofocus control is revealed.
    const reveal = !opening || pick === af;
    if (!pick || !focusEl(pick, reveal)) safe(() => ui.root.focus({ preventScroll: true }));
    if (opening && m && !reveal) m.scrollTop = 0;
  }
  function focusDetail() {
    const d = ui.main && ui.main.querySelector('[data-detail]');
    if (d && visible(d) && d.childElementCount) { focusEl(d); return true; }
    return false;
  }
  // ------------------------------------------------------------ navigation (C-011 AC-nav-2): one trail of drills per console
  // Note: 'ref' is the hidden reference card (no tab): every followed id can open there, so no id is a dead end.
  const canView = (t, k) => !!t && (k === 'ref' || (VIEWS[t.role] || []).some((v) => v[0] === k));
  const TRAIL_MAX = 20;
  const NO_SNAP = new Set(['trail', 'view']);
  const clone = (v) => (Array.isArray(v) ? v.map(clone) : v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
  function trailOf(id) { const s = S(id); return s.trail || (s.trail = []); }
  function snapSel(sel) { const o = {}; for (const k of Object.keys(sel)) if (!NO_SNAP.has(k)) o[k] = clone(sel[k]); return o; }
  function viewLabel(t, k) { if (k === 'ref') return 'Reference'; const v = (VIEWS[t.role] || []).find((x) => x[0] === k); return v ? v[1] : k; }
  // Note: a crumb names the view and, when there is one, its selected subject.
  function placeLabel(t, view, sel) {
    const subj = view === 'ref' ? sel.ref : view === 'work' ? sel.work : view === 'runs' ? sel.run : view === 'controls' ? sel.ctl : view === 'editor' ? sel.prog : view === 'programs' ? sel.pview : view === 'readings' ? sel.rdFocus : view === 'diag' ? sel.diagFocus : view === 'cw' ? sel.cwFocus : null;
    return viewLabel(t, view) + (subj ? ' · ' + subj : '');
  }
  function place() {
    const t = OPS.term.get(ui.open), sel = S(ui.open), a = document.activeElement;
    return { view: ui.view, sel: snapSel(sel), scroll: docScroll(), focus: a && ui.root && ui.root.contains(a) ? fkey(a) : null, label: placeLabel(t, ui.view, sel) };
  }
  // Note: the plain switch (no trail change); false when this console has no such view.
  function showView(k, opts) {
    const t = OPS.term.get(ui.open);
    if (!canView(t, k)) return false;
    stashEditor();
    ui.view = k;
    S(ui.open).view = k;
    renderShell();
    if (!(opts && opts.detail && focusDetail())) focusDefault(true);
    return true;
  }
  // Note: a root switch (tab click, digit key, console letter, C&W strip) starts a new trail.
  function switchView(k, opts) {
    const t = OPS.term.get(ui.open);
    if (!canView(t, k) || k === 'ref') return false;
    trailOf(ui.open).length = 0;
    return showView(k, opts);
  }
  // Note: one drill pushes one trail entry, and only when the target view exists here (a failed switch pushes nothing).
  function drill(k, patch, opts) {
    const t = OPS.term.get(ui.open);
    if (!canView(t, k)) return false;
    const from = place();
    const tr = trailOf(ui.open);
    tr.push(from);
    if (tr.length > TRAIL_MAX) tr.shift();
    if (patch) Object.assign(S(ui.open), patch);
    return showView(k, opts);
  }
  // Note: the drill entry handed to 87a (its callers set the selection first, then switch).
  function drillView(k, opts) { return drill(k, null, opts); }
  function restorePlace(p) {
    const sel = S(ui.open);
    for (const k of Object.keys(sel)) if (!NO_SNAP.has(k)) delete sel[k];
    Object.assign(sel, clone(p.sel));
    showView(p.view);
    restoreDocScroll(p.scroll);
    const e = p.focus ? findByKey(p.focus) : null;
    if (e) { focusEl(e, false); roveAll(); drawSoftKeys(); }
  }
  // Note: Back: one step along the trail; Up: back to the trail root; a crumb: back to that entry.
  function navBack() { const p = trailOf(ui.open).pop(); if (!p) return false; restorePlace(p); return true; }
  function navUp() { const tr = trailOf(ui.open); if (!tr.length) return false; const p = tr[0]; tr.length = 0; restorePlace(p); return true; }
  function navTo(i) { const tr = trailOf(ui.open); if (i < 0 || i >= tr.length) return false; const p = tr[i]; tr.length = i; restorePlace(p); return true; }
  // Note: follows an id at this console: its first place here, else the reference card (held-at rows, tablet hint, catalogue entry).
  function navGo(id) {
    const t = OPS.term.get(ui.open);
    if (!t || !id) return false;
    const r = OPS.ref.resolve(id, t.id);
    OPS.ctx.subject = { id, label: r.label, kind: r.kind, from: t.id };
    const h = r.here[0];
    if (h && drill(h.view, Object.assign({}, h.sel), { detail: true })) return true;
    return drill('ref', { ref: id }, { detail: true });
  }
  // Note: focus areas cycled with Tab / Shift+Tab in CMD mode: the nav, then each marked region of the view in document order.
  function regions() {
    const out = [];
    const nb = ui.nav && (ui.nav.querySelector('button[tabindex="0"]') || ui.nav.querySelector('button.on'));
    if (nb) out.push(ui.nav);
    for (const r of ui.main ? ui.main.querySelectorAll('[data-region]') : []) if (visible(r)) out.push(r);
    if (out.length < 2 && ui.main) out.push(ui.main);
    return out;
  }
  function regionEntry(r) {
    if (r === ui.nav) return ui.nav.querySelector('button[tabindex="0"]') || ui.nav.querySelector('button.on');
    if (r.matches(FOCUSABLE)) return r;
    return listEntry(r) || tabbables(r)[0] || null;
  }
  function cycleRegion(dir) {
    const rs = regions();
    if (!rs.length) return;
    const a = document.activeElement;
    let i = -1;
    rs.forEach((r, k) => { if (r === a || r.contains(a)) i = k; });
    for (let n = 1; n <= rs.length; n++) {
      const r = rs[(((i + dir * n) % rs.length) + rs.length) % rs.length];
      const e = regionEntry(r);
      if (e && focusEl(e)) return;
    }
  }
  // Note: Backspace: one step back along the trail; with an empty trail, from a detail pane back to its list.
  function goBack() {
    if (navBack()) return true;
    const a = document.activeElement;
    const pane = a && a.closest && a.closest('[data-detail]');
    if (pane && ui.main.contains(pane)) {
      const e = listEntry(pane.parentElement) || listEntry(ui.main);
      if (e) { focusEl(e); return true; }
    }
    return false;
  }
  // Note: Back returns to the same filter and scroll positions of the page it left (G7).
  function docScroll() {
    const m = ui.main;
    if (!m) return null;
    const pick = (sel) => { const e = m.querySelector(sel); return e ? e.scrollTop : 0; };
    return { main: m.scrollTop, list: pick('[data-list]'), detail: pick('[data-detail]') };
  }
  function restoreDocScroll(sc) {
    if (!sc) return;
    const apply = () => {
      const m = ui.main;
      if (!m) return;
      m.scrollTop = sc.main;
      const l = m.querySelector('[data-list]'), d = m.querySelector('[data-detail]');
      if (l) l.scrollTop = sc.list;
      if (d) d.scrollTop = sc.detail;
    };
    apply();
    setTimeout(apply, 50);
  }
  // Note: manual references and error codes inside documentation are followed at this documentation terminal (search), never opened inline elsewhere.
  // Note: Back returns to the same filter, query, selection and scroll (trail entry: snapSel + docScroll, restored by restorePlace).
  function followRef(ref) {
    const t = OPS.term.get(ui.open);
    if (!canView(t, 'search')) return navGo(ref);
    // Note: a code followed inside the catalogue stays there, filtered to that entry.
    if (ui.view === 'errors' && /^[EVR]-[A-Z]+-\d{4}$/.test(ref)) return drill('errors', { ef: ref }, { detail: true });
    return drill('search', { q: ref, open: null }, { detail: true });
  }
  const REF_RE = /([A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)*\s?§\s?\d+(?:\.\d+)*)|(\b[A-Z]-[A-Z]{2,6}-\d{4}\b)/g;
  function refNodes(text) {
    text = String(text === undefined || text === null ? '' : text);
    const out = [];
    let pos = 0, m;
    REF_RE.lastIndex = 0;
    while ((m = REF_RE.exec(text))) {
      const ref = m[0];
      const ok = m[1] ? manualsFor(ref).length > 0 : !!OPS.diag.get(ref);
      if (!ok) continue;
      if (m.index > pos) out.push(text.slice(pos, m.index));
      out.push(el('button', { class: 'ref', type: 'button', 'data-ref': ref, onclick: () => followRef(ref) }, ref));
      pos = m.index + ref.length;
    }
    if (pos < text.length) out.push(text.slice(pos));
    return out;
  }
  function listKey(e, item) {
    const list = item.closest('[data-list]');
    if (!list) return false;
    const its = listItems(list).filter(visible);
    const i = its.indexOf(item), horiz = list.getAttribute('data-list') === 'h';
    let j = -1;
    if (e.key === 'ArrowDown' || (horiz && e.key === 'ArrowRight')) j = Math.min(its.length - 1, i + 1);
    else if (e.key === 'ArrowUp' || (horiz && e.key === 'ArrowLeft')) j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = its.length - 1;
    else if (e.key === 'PageDown') j = Math.min(its.length - 1, i + 10);
    else if (e.key === 'PageUp') j = Math.max(0, i - 10);
    if (j >= 0) {
      if (its[j]) { focusEl(its[j]); roveAll(); }
      return true;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (item.tagName === 'BUTTON') return false;
      const opens = item.hasAttribute('data-opens');
      item.click();
      if (opens) focusDetail();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ command mode (CMD): digits, letters, movement; arm/execute; soft-key bar; key map
  function cmdKey(e) {
    const k = e.key, a = document.activeElement, t = OPS.term.get(ui.open);
    const dm = /^(?:Digit|Numpad)([1-9])$/.exec(e.code || '');
    if (dm) { const v = (VIEWS[t.role] || [])[+dm[1] - 1]; if (v) switchView(v[0]); else flash('no view ' + dm[1]); return true; }
    if (k === '?') { toggleKmap(); return true; }
    if (k === '/') { jumpField(k); return true; }
    if (k === ':') { flash('no command prompt · programs start from physical controls or automatic events'); return true; }
    if (k === 'Tab') { cycleRegion(e.shiftKey ? -1 : 1); return true; }
    const onItem = !!(a && a.hasAttribute && a.hasAttribute('data-item'));
    const onScroll = !!(a && a.hasAttribute && a.hasAttribute('data-scroll'));
    if (/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End)$/.test(k)) {
      if (onItem) { listKey(e, a); return true; }
      // Note: Home off a list item and off a scroll pane goes up to the trail root (Up).
      if (k === 'Home' && !onScroll && navUp()) return true;
      if (onScroll) return false;
      const le = listEntry(ui.main);
      if (le && visible(le)) { focusEl(le); return true; }
      return false;
    }
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === '[' || k === ']') {
      // Note: Shift+Left/Right keeps horizontal scrolling for wide drawings.
      if (e.shiftKey && k.startsWith('Arrow') && onScroll) return false;
      stepItem(k === 'ArrowLeft' || k === '[' ? -1 : 1);
      return true;
    }
    if (k === 'Enter' || k === ' ') {
      if (a && a.hasAttribute && a.hasAttribute('data-pane')) { editDraft(); return true; }
      if (onItem && listKey(e, a)) return true;
      return false;
    }
    if (k === 'Backspace') { goBack(); return true; }
    if (k.length === 1 && /[a-z]/i.test(k)) { softPress(k.toLowerCase(), e.shiftKey); return true; }
    return false;
  }
  function findByKey(key) { return key ? [...ui.root.querySelectorAll(FOCUSABLE + ', [data-item]')].find((e) => fkey(e) === key && visible(e)) || null : null; }
  function primaryList() {
    const lists = [...(ui.main ? ui.main.querySelectorAll('[data-list]') : [])].filter((l) => listItems(l).some(visible));
    return lists.find((l) => listItems(l).some((x) => x.hasAttribute('data-opens'))) || lists[0] || null;
  }
  // Note: Left/Right and [ ]: previous/next section inside a document pane, else previous/next item of the view's list (opened at once).
  function stepItem(dir) {
    const a = document.activeElement;
    const pane = a && a.closest ? a.closest('[data-detail]') || (a === ui.main ? ui.main : null) : null;
    if (pane) {
      const secs = [...pane.querySelectorAll('[data-sec]')].filter(visible);
      if (secs.length) {
        let i = secs.findIndex((x) => x.classList.contains('secon'));
        if (i < 0) i = dir > 0 ? -1 : secs.length;
        const j = Math.max(0, Math.min(secs.length - 1, i + dir));
        if (j === i) { flash(dir > 0 ? 'last section' : 'first section'); return; }
        for (const x of secs) x.classList.toggle('secon', x === secs[j]);
        safe(() => secs[j].scrollIntoView({ block: 'start' }));
        return;
      }
    }
    const own = a && a.hasAttribute && a.hasAttribute('data-item') ? a.closest('[data-list]') : null;
    const list = own && own !== ui.nav ? own : primaryList();
    if (!list) { flash('no items in this view'); return; }
    const its = listItems(list).filter(visible);
    if (!its.length) return;
    let i = its.findIndex((x) => x.classList.contains('on'));
    if (i < 0) i = its.indexOf(a);
    if (i < 0) i = its.findIndex((x) => x.getAttribute('tabindex') === '0');
    const j = Math.max(0, Math.min(its.length - 1, i + dir));
    if (i >= 0 && j === i) { flash(dir > 0 ? 'last item' : 'first item'); return; }
    const nx = its[j], key = fkey(nx), inList = !!(a && list.contains(a)), opens = nx.hasAttribute('data-opens');
    if (opens) nx.click();
    if (inList || !opens) { const e2 = findByKey(key) || nx; focusEl(e2); roveAll(); }
    drawSoftKeys();
  }
  function jumpField(k) {
    const t = OPS.term.get(ui.open);
    const find = () => (ui.main ? [...ui.main.querySelectorAll('[data-slash]')].find(visible) : null);
    let f = find();
    if (!f) { flash('no search field in this view'); return; }
    focusEl(f);
    if (f.getAttribute('data-fk') !== 'lookup' && f.select) safe(() => f.select());
  }
  function editDraft() {
    const ta = ui.root.querySelector('.code[data-pane] textarea');
    if (ta) focusEl(ta, false); else flash('no draft open');
  }
  function cycleRef(dir) {
    const a = document.activeElement;
    const scope = (a && a.closest && a.closest('[data-detail]')) || (ui.main && ui.main.querySelector('[data-detail]')) || ui.main;
    const refs = scope ? [...scope.querySelectorAll('button.ref')].filter(visible) : [];
    if (!refs.length) { flash('no references in this document'); return; }
    let i = refs.indexOf(a);
    i = i < 0 ? (dir > 0 ? 0 : refs.length - 1) : (i + dir + refs.length) % refs.length;
    focusEl(refs[i]);
  }
  // Note: virtual soft keys per view (actions without a button of their own); buttons and fields declare theirs with data-sk.
  const VKEYS = {
    editor: () => {
      const q = ui.root.querySelector('.code[data-pane] .qin input');
      return [{ k: 'e', label: 'EDIT DRAFT', on: !!ui.root.querySelector('.code[data-pane]'), run: editDraft },
        { k: 'q', label: 'QUANTITY', on: !!q, run: () => { const x = ui.root.querySelector('.code[data-pane] .qin input'); if (x) { focusEl(x); safe(() => x.select()); } } }];
    },
    runs: () => [{ k: 't', label: 'TRACE', on: !!(ui.main && ui.main.querySelector('[data-detail]')), run: () => { if (!focusDetail()) flash('no trace'); } }],
    diag: () => [{ k: 't', label: 'OPEN TRACE', on: true, run: () => { const a = document.activeElement; const r = a && a.closest && a.closest('tr[data-item]'); if (r && r.onclick) r.click(); else flash('no run for this entry'); } }],
    overview: () => [{ k: 'f', label: 'FOLD ALL', on: !!(ui.main && ui.main.querySelector('[aria-expanded="true"]')), run: () => { const t = OPS.term.get(ui.open), sel = S(t.id); sel.open = {}; RENDER.overview(ui.main, t, true); } }],
  };
  VKEYS.search = VKEYS.manuals = VKEYS.errors = () => [{ k: 'r', label: 'NEXT REF', on: !!(ui.main && ui.main.querySelector('button.ref')), run: (shift) => cycleRef(shift ? -1 : 1) }];
  // Note: console-wide letters (fallback when the view does not use the letter): jump to a view.
  const ROLEKEYS = { prog: [['e', 'editor', 'EDITOR'], ['t', 'runs', 'TRACES'], ['g', 'readings', 'READINGS'], ['d', 'diag', 'DIAG'], ['i', 'inspect', 'INSPECT']], ops: [['k', 'cw', 'C&W'], ['t', 'runs', 'TRACES'], ['d', 'diag', 'DIAG'], ['p', 'programs', 'PROGRAMS']] };
  ROLEKEYS.altops = ROLEKEYS.ops;
  function softKeys() {
    const t = OPS.term.get(ui.open);
    if (!t || !ui.main) return [];
    const out = [], seen = new Set();
    const add = (x) => { if (x && !seen.has(x.k)) { seen.add(x.k); out.push(x); } };
    for (const b of ui.main.querySelectorAll('[data-sk]')) if (visible(b)) add({ k: b.dataset.sk, label: b.dataset.sl || b.textContent.trim(), el: b, on: !b.disabled, arm: b.hasAttribute('data-arm') });
    for (const x of VKEYS[ui.view] ? VKEYS[ui.view](t) : []) add(x);
    // Note: U goes up to the trail root; R steps through the followable ids of the view.
    if (trailOf(t.id).length) add({ k: 'u', label: 'UP', on: true, run: () => navUp() });
    if (ui.main.querySelector('button.ref')) add({ k: 'r', label: 'NEXT REF', on: true, run: (shift) => cycleRef(shift ? -1 : 1) });
    for (const [k, v, label] of ROLEKEYS[t.role] || []) {
      if (v === ui.view) continue;
      add({ k, label, on: true, role: true, run: () => { switchView(v); if (k === 'e') editDraft(); } });
    }
    return out;
  }
  function softPress(k, shift) {
    const s = softKeys().find((x) => x.k === k);
    if (!s) { flash(k.toUpperCase() + ' · no action in this view'); return; }
    if (!s.on) { flash(s.label + ' · not available'); return; }
    if (s.arm && !(ui.armed && ui.armed.k === k && performance.now() < ui.armed.until)) { armKey(k, s.label); return; }
    if (s.arm) disarm();
    if (s.run) { s.run(shift); drawSoftKeys(); return; }
    const x = s.el;
    if (isEditable(x)) { focusEl(x); if (x.tagName === 'INPUT' && x.select) safe(() => x.select()); return; }
    ui.armBypass = true;
    try { x.click(); } finally { ui.armBypass = false; }
    drawSoftKeys();
  }
  // Note: arm/execute for controls that change hardware or stop work: first press arms (3 s), the same key again executes, anything else disarms.
  function armKey(k, label) {
    ui.armed = { k, label: String(label || '').toUpperCase(), until: performance.now() + 3000 };
    clearTimeout(ui.armT);
    ui.armT = setTimeout(() => { if (ui.armed && ui.armed.k === k) { disarm(); flash('arm timed out'); } }, 3000);
    markArmed();
    drawSoftKeys();
  }
  function disarm() {
    if (!ui.armed) return;
    ui.armed = null;
    clearTimeout(ui.armT);
    markArmed();
    drawSoftKeys();
  }
  function markArmed() {
    if (!ui.root) return;
    for (const b of ui.root.querySelectorAll('[data-sk]')) b.classList.toggle('armed', !!ui.armed && b.dataset.sk === ui.armed.k && b.hasAttribute('data-arm'));
  }
  function onClickArm(e) {
    if (!ui.open || ui.armBypass) return;
    const b = e.target && e.target.closest ? e.target.closest('button[data-arm]') : null;
    if (ui.armed && (!b || b.dataset.sk !== ui.armed.k)) disarm();
    if (!b || b.disabled) return;
    if (ui.armed && ui.armed.k === b.dataset.sk && performance.now() < ui.armed.until) { disarm(); return; }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    armKey(b.dataset.sk, b.dataset.sl || b.textContent.trim());
  }
  function flash(msg) {
    ui.msg = String(msg || '');
    clearTimeout(ui.msgT);
    ui.msgT = setTimeout(() => { ui.msg = ''; drawSoftKeys(); }, 2500);
    drawSoftKeys();
  }
  // Note: letter key caps on buttons and fields that own a soft key.
  function decorateKeys() {
    if (!ui.main) return;
    for (const b of ui.main.querySelectorAll('button[data-sk]')) {
      if (!b.querySelector(':scope > .kc')) b.insertBefore(el('span', { class: 'kc' }, b.dataset.sk.toUpperCase()), b.firstChild);
      b.setAttribute('aria-keyshortcuts', b.dataset.sk.toUpperCase());
    }
    for (const f of ui.main.querySelectorAll('input[data-sk], select[data-sk]')) {
      const prev = f.previousElementSibling;
      if (!(prev && prev.classList.contains('kc') && prev.dataset.for === f.dataset.sk)) f.insertAdjacentElement('beforebegin', el('span', { class: 'kc', 'data-for': f.dataset.sk }, f.dataset.sk.toUpperCase()));
    }
    markArmed();
  }
  let skQueued = false;
  function queueSoftKeys() { if (skQueued) return; skQueued = true; Promise.resolve().then(() => { skQueued = false; drawSoftKeys(); }); }
  // Note: EDIT-mode keys shown for the focused field.
  function editKeys(a) {
    const L = [];
    if (a.tagName === 'TEXTAREA') L.push(['Tab', 'indent'], ['⇧Tab', 'outdent']);
    else if (a.closest && a.closest('.qin')) {
      if (a.tagName === 'SELECT') L.push(['↑↓', 'unit']);
      else L.push(['↑↓', 'step'], ['⇧↑↓', '×10'], ['⏎', 'set']);
      L.push(['Tab', 'next field']);
    } else if (a.getAttribute('data-fk') === 'lookup') L.push(['⏎', 'look up'], ['↑↓', 'history']);
    else if (a.hasAttribute('data-results')) L.push(['⏎', 'to list'], ['↓', 'results']);
    else if (a.getAttribute('data-fk') && a.getAttribute('data-fk').startsWith('set:')) L.push(['↑↓', 'step'], ['⇧↑↓', '×10'], ['⏎', 'set']);
    else if (a.getAttribute('data-fk') === 'newproc') L.push(['⏎', 'create']);
    else L.push(['⏎', 'enter']);
    L.push(['Esc', 'cmd mode · keeps text']);
    return L;
  }
  function drawSoftKeys() {
    const sk = ui.sk;
    if (!sk || !ui.open) return;
    const t = OPS.term.get(ui.open);
    const edit = editMode(), a = document.activeElement;
    const views = (VIEWS[t.role] || []).length;
    const keys = edit ? [] : softKeys();
    // Note: movement keys are listed only where the view has something to move through.
    const moves = !edit && !!(primaryList() || (ui.main && ui.main.querySelector('[data-sec]')));
    const back = !edit && !!((ui.main && ui.main.querySelector('[data-detail]')) || trailOf(ui.open).length);
    const common = edit ? editKeys(a) : [[views > 1 ? '1–' + views : null, 'view'], [moves ? '↑↓' : null, 'select'], [moves ? '[ ]' : null, 'item'], ['⏎', 'open'], [back ? '⌫' : null, 'back'], ['Tab', 'area'],
      [ui.main && ui.main.querySelector('[data-slash]') ? '/' : null, ui.main && ui.main.querySelector('[data-slash][data-fk=lookup]') ? 'look up' : 'search'], ['?', 'keys'], ['Esc', 'leave']].filter((x) => x[0]);
    const armedK = ui.armed ? ui.armed.k : null;
    const msg = ui.armed ? `press ${ui.armed.k.toUpperCase()} again to execute · ${ui.armed.label}` : ui.msg;
    const sig = [edit, msg, keys.map((x) => x.k + x.label + x.on + (x.k === armedK)).join(','), common.map((x) => x.join(':')).join(',')].join('|');
    if (sig === ui.skSig) return;
    ui.skSig = sig;
    sk.innerHTML = '';
    sk.appendChild(el('span', { class: 'mode' + (edit ? ' edit' : ''), title: edit ? 'EDIT mode: keys type into the field' : 'CMD mode: keys are commands' }, edit ? 'EDIT' : 'CMD'));
    const cap = (x, extra) => el('span', { class: 'k' + (extra || '') }, el('span', { class: 'kc' }, x[0]), x[1]);
    for (const x of keys) {
      const k = el('span', { class: 'k' + (x.on ? '' : ' off') + (x.role ? ' vk' : '') + (x.k === armedK ? ' armed' : ''), 'data-skey': x.k, title: x.arm ? 'press twice to execute' : null }, el('span', { class: 'kc' }, x.k.toUpperCase()), x.label + (x.arm ? ' ×2' : ''));
      // Note: soft keys can be pressed with the mouse too; focus stays where it is.
      k.addEventListener('mousedown', (e) => e.preventDefault());
      k.addEventListener('click', () => softPress(x.k, false));
      k.style.cursor = 'pointer';
      sk.appendChild(k);
    }
    if (keys.length) sk.appendChild(el('span', { class: 'sep' }));
    for (const x of common) sk.appendChild(cap(x));
    sk.appendChild(el('span', { class: 'msg', role: 'status', 'aria-live': 'polite' }, msg || ''));
  }
  // Note: in-console key map for this console and view (keys only, not documentation).
  function toggleKmap() { if (ui.kmap) closeKmap(); else openKmap(); }
  function closeKmap() { if (ui.kmap) { ui.kmap.remove(); ui.kmap = null; } }
  function openKmap() {
    const t = OPS.term.get(ui.open);
    const box = el('div', { class: 'kmap', role: 'dialog', 'aria-label': 'Key map' });
    const tbl = (rows) => el('table', null, rows.map(([k, v]) => el('tr', null, el('td', null, [].concat(k).map((x) => el('span', { class: 'kc' }, x))), el('td', null, v))));
    const vname = ((VIEWS[t.role] || []).find((v) => v[0] === ui.view) || [, ui.view])[1];
    const ks = softKeys();
    const vk = ks.filter((x) => !x.role);
    box.appendChild(el('h4', { style: 'margin-top:0' }, 'Keys · ' + vname + ' · ' + t.label));
    box.appendChild(tbl(vk.length ? vk.map((x) => [x.k.toUpperCase(), x.label.toLowerCase() + (x.arm ? ' (armed: press twice within 3 s)' : '') + (x.on ? '' : ' · not available now')]) : [['—', 'no letter keys in this view']]));
    const rk = ks.filter((x) => x.role);
    if (rk.length) { box.appendChild(el('h4', null, 'Console')); box.appendChild(tbl(rk.map((x) => [x.k.toUpperCase(), x.label.toLowerCase()]))); }
    box.appendChild(el('h4', null, 'Views'));
    box.appendChild(tbl((VIEWS[t.role] || []).map(([, l], i) => [String(i + 1), l.toLowerCase()])));
    box.appendChild(el('h4', null, 'CMD mode'));
    box.appendChild(tbl([[['↑', '↓', 'PgUp', 'PgDn', 'Home', 'End'], 'move in the list or scroll the pane'], [['←', '→', '[', ']'], 'previous / next item (section inside a document)'], ['⏎', 'open the selected row · edit the draft'], ['⌫', 'back one step along the trail (empty trail: from a detail back to its list)'], [['U', 'Home'], 'up to the start of the trail'], [['Tab', '⇧Tab'], 'next / previous area'], ['/', 'search or lookup field (EDIT mode)'], ['?', 'this key map'], ['Esc', 'leave the console']]));
    box.appendChild(el('h4', null, 'EDIT mode'));
    box.appendChild(tbl([['Esc', 'back to CMD mode (nothing is lost)'], ['Tab', 'draft: indent · fields: next field'], ['⏎', 'look up / search / set'], ['↑↓', 'lookup: history · quantity: step (⇧ ×10) · unit: choose']]));
    box.appendChild(el('div', { class: 'dim', style: 'margin-top:6px' }, 'Ctrl, Alt, Cmd and F-keys stay with the browser.'));
    ui.root.appendChild(box);
    ui.kmap = box;
  }
  // Note: Up/Down step a number field by its last shown digit (Shift ×10), keeping the text a plain number.
  function stepNumber(inp, dir, big) {
    const s = String(inp.value).trim(), v = parseFloat(s);
    if (!Number.isFinite(v)) return false;
    const d = (/\.(\d+)/.exec(s) || [, ''])[1].length;
    const nv = v + dir * Math.pow(10, -d) * (big ? 10 : 1);
    inp.value = nv.toFixed(d);
    return true;
  }

  // ------------------------------------------------------------ views
  const RENDER = {};
  const S = (tid) => ui.sel[tid] || (ui.sel[tid] = {});
  // Note: a click-driven rebuild keeps keyboard focus on the same row (stable data-k key).
  const rowFocus = (redraw) => () => {
    const a = document.activeElement, k = a && ui.root && ui.root.contains(a) ? fkey(a) : null;
    redraw();
    if (k && ui.root) { const tgt = findByKey(k); if (tgt) { focusEl(tgt, false); roveAll(); } }
  };
  function sectionTitle(txt, extra) { return el('h3', null, txt, extra || null); }
  function unavailable(main, what) { main.innerHTML = ''; main.appendChild(el('div', { class: 'unavail' }, what)); }

  // ------------------------------------------------------------ references (C-011 AC-nav-1, C-024): one resolver over the registries, no id whitelist
  // Note: OPS.ctx.subject is session state only (never saved): the last followed subject, offered as Continue at another console and read by the tablet.
  OPS.ctx = OPS.ctx || { subject: null };
  let gridReady = null;
  function gridHost() {
    const G = OPS.grid;
    if (!G || !G.linkify) return null;
    if (gridReady !== G) {
      gridReady = G;
      G.refHost('console', (id) => { if (ui.open) navGo(id); });
      // Note: a token links only when a registry knows it (refKnown), never by its shape.
      G.resolves = refKnown;
    }
    return G;
  }
  // Note: re-links a subtree that a handler rebuilt outside a view render (filters, lookups).
  const relink = (node) => { const G = gridHost(); if (G && node) { G.linkify(node); if (G.polish) G.polish(node); } };
  const RUN_RE = /^[A-Z][A-Z0-9]+-\d+$/, ERR_RE = /^[EVRW]-[A-Z]{2,6}-\d{4}$/, DLOG_RE = /^D\d{6}$/, CW_RE = /^[A-Z][A-Z_]+:/;
  const hasView = (t, v) => !!t && (VIEWS[t.role] || []).some((x) => x[0] === v);
  const listsProg = (t, pid) => !!(t && OPS.prog && OPS.prog.list) && (safe(() => OPS.prog.list(t.id), []) || []).some((p) => p.id === pid);
  const opsTerms = () => OPS.term.list().filter((x) => x.role === 'ops' || x.role === 'altops');
  // Note: readings scope per terminal (devices and what they rely on), cached for 10 s of simulation time.
  const rdScope = new Map();
  function readingsHas(t, id) {
    if (!hasView(t, 'readings')) return false;
    const b = Math.floor(OPS.clock.t / 10), hit = rdScope.get(t.id);
    if (hit && hit.b === b) return hit.set.has(id);
    const set = new Set((safe(() => readingsModel(t).rows, []) || []).map((r) => r.id));
    rdScope.set(t.id, { b, set });
    return set.has(id);
  }
  // Note: an order or event id resolves only when the store holds it.
  function opOrEventExists(id) {
    if (id.startsWith('OP-')) return !!(OPS.op && OPS.op.get && safe(() => OPS.op.get(id), null));
    const E = OPS.events;
    return !!(E && ((E.get && safe(() => E.get(id), null)) || (E.chain && (safe(() => E.chain(id), []) || []).length)));
  }
  // Note: a manual resolves by its id, ref, code or alias only (no title prefix guess).
  function manualsExact(ref) {
    const key = String(ref || '').replace(/\s*§.*$/, '').replace(/\s*·.*$/, '').trim().toUpperCase();
    const rr = OPS.content && OPS.content.resolveRef ? safe(() => OPS.content.resolveRef(ref), null) : null;
    if (rr) return manualsFor(ref);
    return key ? manualsFor(ref).filter((d) => [d.id, d.ref, d.code, ...(d.aliases || [])].some((x) => x && String(x).toUpperCase() === key)) : [];
  }
  // Note: C-011/C-024: the link test for text tokens, the same registries as resolveNow without the per-terminal places; cached for one simulation tick.
  const knownCache = new Map();
  let knownAt = null;
  function refKnown(id) {
    id = String(id || '').trim();
    if (!id) return false;
    if (knownAt !== OPS.clock.t) { knownCache.clear(); knownAt = OPS.clock.t; }
    if (knownCache.has(id)) return knownCache.get(id);
    const v = !!(OPS.term.get(id)
      || (OPS.controls && OPS.controls.get && safe(() => OPS.controls.get(id), null))
      || (prog() && prog().get && safe(() => prog().get(id), null))
      || OPS.equip.get(id)
      || (OPS.deps && OPS.deps.pseudo && safe(() => OPS.deps.pseudo(id), null))
      || (RUN_RE.test(id) && !/^(OP|EV)-/.test(id) && runs() && runs().get && safe(() => runs().get(id), null))
      || (/^(OP|EV)-\d+$/.test(id) && opOrEventExists(id))
      || (DLOG_RE.test(id) && (safe(() => OPS.diag.log(), []) || []).some((x) => x.id === id))
      || (CW_RE.test(id) && OPS.cw && OPS.cw.active && ((safe(() => OPS.cw.active(), []) || []).some((x) => x.id === id) || (safe(() => OPS.cw.history(200), []) || []).some((x) => x.id === id)))
      || (ERR_RE.test(id) && OPS.diag.get(id))
      || (OPS.records && OPS.records.get && safe(() => OPS.records.get(id), null))
      || (OPS.stores && OPS.stores.item && safe(() => OPS.stores.item(id), null))
      || (/§|^[A-Z][A-Z0-9-]+$/.test(id) && manualsExact(id).length)
      || (OPS.services && OPS.services.NODES && OPS.services.NODES[id]));
    knownCache.set(id, v);
    return v;
  }
  function resolveNow(id, t) {
    const r = { id, kind: 'unknown', label: 'Reference unavailable', here: [], heldAt: [], place: null, tablet: null, entry: null };
    const add = (v, sel) => { if (hasView(t, v) || (t && v === 'panel' && t.role === 'panel')) r.here.push({ view: v, sel }); };
    const held = (ids) => { for (const x of ids) { const w = OPS.term.get(x); if (w && !r.heldAt.some((h) => h.terminal === w.id)) r.heldAt.push({ terminal: w.id, label: w.label, room: w.room || w.area || '' }); } };
    const T = OPS.tablet, P = prog();
    const tt = OPS.term.get(id);
    if (tt) { r.kind = 'terminal'; r.label = tt.label; held([id]); return r; }
    const ctl = OPS.controls && OPS.controls.get ? safe(() => OPS.controls.get(id), null) : null;
    if (ctl) {
      const rec = controlRecord(id), h = rec ? controlHint(rec, t ? t.id : null) : null;
      r.kind = 'control'; r.label = (h && h.human) || ctl.label || id;
      r.place = h ? h.place + (h.area ? ' · ' + h.area : '') : null;
      add('controls', { ctl: id, cf: '', cfold: true });
      held(rec ? rec.progTerms : []);
      r.tablet = 'Operate it there; edit its binding on the Ops tablet (Q) at ' + (r.place || 'the control');
      return r;
    }
    const g = P && P.get ? safe(() => P.get(id), null) : null;
    if (g) {
      const bind = !!(T && T.isBinding && safe(() => T.isBinding(id), false));
      r.kind = bind ? 'binding' : 'program'; r.label = (g.name || id) + (g.active ? ' r' + g.active.rev : '');
      const progs = OPS.term.list('prog').filter((x) => listsProg(x, id));
      if (t && t.role === 'prog' && progs.some((x) => x.id === t.id)) add('editor', { prog: id, node: bind ? 'binding' : 'procedure', nodeSet: id, bind: null, diags: null, save: null });
      else if (t && (t.role === 'ops' || t.role === 'altops') && listsProg(t, id)) add('programs', { pview: id });
      held(progs.map((x) => x.id));
      // Note: a program no terminal lists (a controller rule) still names its host controller, which is a ref onward.
      if (!r.place && g.host) r.place = 'runs on ' + g.host;
      if (bind) r.tablet = safe(() => T.editHint(id), null);
      return r;
    }
    const dev = OPS.equip.get(id), ps = !dev && OPS.deps && OPS.deps.pseudo ? safe(() => OPS.deps.pseudo(id), null) : null;
    if (dev || ps) {
      r.kind = 'equipment'; r.label = (dev && dev.label) || (ps && ps.label) || id;
      if (t && t.role === 'panel' && t.panel && t.panel.device === id) add('panel', {});
      if (readingsHas(t, id)) add('readings', { rdFocus: id });
      if (dev && hasView(t, 'inspect')) add('inspect', { lookup: id });
      for (const x of OPS.term.list()) if ((x.panel && x.panel.device === id) || readingsHas(x, id)) held([x.id]);
      return r;
    }
    if (RUN_RE.test(id) && !/^(OP|EV)-/.test(id)) {
      const R = runs(), run = R && R.get ? safe(() => R.get(id), null) : null;
      // Note: only a run the store holds resolves; in worker mode a new run links once the worker's answer arrives.
      if (run) {
        r.kind = 'run'; r.label = 'Run ' + id + (run && run.program ? ' · ' + run.program : '');
        if (!t || t.role !== 'prog' || !run || listsProg(t, run.program) || run.terminal === t.id) add('runs', { run: id });
        held(opsTerms().map((x) => x.id));
        if (run) held(OPS.term.list('prog').filter((x) => listsProg(x, run.program)).map((x) => x.id));
        return r;
      }
    }
    if (/^(OP|EV)-\d+$/.test(id) && opOrEventExists(id)) {
      const isOp = id.startsWith('OP-');
      const op = isOp && OPS.op && OPS.op.get ? safe(() => OPS.op.get(id), null) : null;
      r.kind = isOp ? 'order' : 'event'; r.label = (isOp ? 'Work order ' : 'Event ') + id + (op ? ' · ' + [op.kind, op.device].filter(Boolean).join(' ') : '');
      const row = t && hasView(t, 'work') ? (workRowsFor(t) || []).find((w) => (isOp ? w.operationId === id : w.eventId === id)) : null;
      if (row) add('work', { work: workKey(row) });
      if (op && op.device && readingsHas(t, op.device)) add('readings', { rdFocus: op.device });
      held(opsTerms().map((x) => x.id));
      return r;
    }
    if (DLOG_RE.test(id)) {
      const d = (safe(() => OPS.diag.log(), []) || []).find((x) => x.id === id);
      if (d) {
        r.kind = 'diagnostic'; r.label = id + ' · ' + d.code + (d.title ? ' · ' + d.title : '');
        add('diag', { diagFocus: id });
        if (d.run) add('runs', { run: d.run });
        held(opsTerms().map((x) => x.id));
        return r;
      }
    }
    if (CW_RE.test(id) && OPS.cw && OPS.cw.active) {
      const a = (safe(() => OPS.cw.active(), []) || []).find((x) => x.id === id) || (safe(() => OPS.cw.history(200), []) || []).find((x) => x.id === id);
      if (a) {
        r.kind = 'alarm'; r.label = a.title || id;
        add('cw', { cwFocus: id });
        held(opsTerms().map((x) => x.id));
        return r;
      }
    }
    const def = ERR_RE.test(id) ? OPS.diag.get(id) : null;
    if (def) {
      r.kind = 'error'; r.label = id + ' · ' + (def.title || '');
      r.entry = def;
      if (hasView(t, 'errors')) add('errors', { ef: id });
      r.here.push({ view: 'ref', sel: { ref: id } });
      held(docTerminalsFor(def.refs || [], null));
      return r;
    }
    const rec = OPS.records && OPS.records.get ? safe(() => OPS.records.get(id), null) : null;
    if (rec) {
      r.kind = 'record'; r.label = rec.title || id;
      // Note: a notice, schedule or roster opens on the Notices tab where the console has one, every other record on Records.
      if (isNoticeRecord(rec) && hasView(t, 'notices')) add('notices', { recN: id, recNq: '' }); else add('records', { rec: id, recq: '' });
      held(OPS.term.list().filter((x) => hasView(x, 'records') || hasView(x, 'notices')).map((x) => x.id));
      return r;
    }
    const item = OPS.stores && OPS.stores.item ? safe(() => OPS.stores.item(id), null) : null;
    if (item) {
      r.kind = 'stock'; r.label = item.label || item.name || id;
      add('stock', { item: id, q: '' });
      held(OPS.term.list().filter((x) => hasView(x, 'stock')).map((x) => x.id));
      return r;
    }
    const mans = /§|^[A-Z][A-Z0-9-]+$/.test(id) ? manualsExact(id) : [];
    if (mans.length) {
      r.kind = 'manual'; r.label = mans[0].ref || mans[0].id;
      if (hasView(t, 'search') && mans.some((d) => d.terminal === t.id || (d.terminals || []).includes(t.id))) add('search', { q: id, open: null });
      held(docTerminalsFor([id], null));
      return r;
    }
    const node = OPS.services && OPS.services.NODES ? OPS.services.NODES[id] : null;
    if (node) { r.kind = 'place'; r.label = node.label || id; return r; }
    return r;
  }
  const refCache = new Map();
  // Note: {id, kind, label, here: [{view, sel}], heldAt: [{terminal, label, room}], place, tablet, entry}; cached per terminal and id for one simulation tick.
  function resolveRef(id, tid) {
    id = String(id || '').trim();
    const t = OPS.term.get(tid) || null, key = (tid || '') + '|' + id, now = OPS.clock.t, hit = refCache.get(key);
    if (hit && hit.at === now) return hit.r;
    const r = resolveNow(id, t);
    if (refCache.size > 4000) refCache.clear();
    refCache.set(key, { at: now, r });
    return r;
  }
  OPS.ref = { resolve: resolveRef };
  // Note: the reference card: what the id is, where it opens here, where it is held, the tablet hand-off and an error's catalogue entry inline.
  RENDER.ref = (main, t, full) => {
    if (!full) return;
    const G = OPS.grid, sel = S(t.id), id = sel.ref;
    main.innerHTML = '';
    const r = resolveRef(id, t.id);
    const rows = [G.row('Reference', r.kind === 'unknown' ? r.label : r.label + ' · ' + r.kind, null, { wide: true }), G.row('Id', id, null, { wide: true })];
    if (r.place) rows.push(G.row('Place', r.place, null, { wide: true }));
    for (const h of r.here.filter((x) => x.view !== 'ref')) rows.push(G.buttons(G.button('Open in ' + viewLabel(t, h.view), () => drill(h.view, Object.assign({}, h.sel), { detail: true }))));
    for (const h of r.heldAt) if (h.terminal !== t.id) rows.push(G.row('Held at', `${r.label} · held at ${h.label}${h.room ? ' (' + h.room + ')' : ''}`, null, { wide: true }));
    if (r.tablet) rows.push(G.row('Edit', r.tablet, null, { wide: true }));
    if (!r.here.length && !r.heldAt.length && !r.tablet && r.kind !== 'unknown') rows.push(G.note('Not shown at any terminal.'));
    const panels = [G.panel(r.kind === 'unknown' ? 'Reference unavailable' : 'Reference', rows, { accent: true })];
    const e = r.entry;
    if (e) {
      const er = [G.row('Code', id + ' · ' + (e.title || ''), null, { wide: true })];
      for (const [k, v] of [['Meaning', e.desc || e.description || e.text], ['Causes', [].concat(e.causes || []).join(' · ')], ['Remedy', [].concat(e.remedy || e.remedies || e.actions || []).join(' · ')], ['Manual', [].concat(e.refs || []).join(' · ')]]) if (v) er.push(G.row(k, String(v), null, { wide: true }));
      panels.push(G.panel('Error catalogue entry', er));
    }
    main.appendChild(el('div', { 'data-detail': '', tabindex: '0', 'data-scroll': '', 'data-region': '', 'data-k': 'ref-detail', 'aria-label': 'Reference' }, G.stack(...panels)));
  };
  // Note: breadcrumb row above the view (AC-nav-3): ‹ Back, the trail with middle crumbs collapsed to …, the current place; with an empty trail, Continue (AC-nav-5).
  function crumbRow(t) {
    const row = el('div', { class: 'crumbs', 'data-crumbs': '', role: 'navigation', 'aria-label': 'Trail' });
    const tr = trailOf(t.id);
    if (tr.length) {
      row.appendChild(el('button', { class: 'cb back', type: 'button', tabindex: '-1', 'data-fk': 'nav-back', title: 'Backspace', onclick: () => navBack() }, '‹ Back'));
      const shown = tr.length > 3 ? [0, null, tr.length - 1] : tr.map((_, i) => i);
      for (const i of shown) {
        row.appendChild(el('span', { class: 'sep' }, '›'));
        if (i === null) row.appendChild(el('span', { class: 'gap', title: tr.slice(1, -1).map((p) => p.label).join(' › ') }, '…'));
        else row.appendChild(el('button', { class: 'cb', type: 'button', tabindex: '-1', 'data-fk': 'crumb:' + i, onclick: () => navTo(i) }, tr[i].label));
      }
      row.appendChild(el('span', { class: 'sep' }, '›'));
      row.appendChild(el('span', { class: 'cur' }, placeLabel(t, ui.view, S(t.id))));
      return row;
    }
    const s = OPS.ctx.subject;
    if (s && s.id && s.from !== t.id) {
      const r = resolveRef(s.id, t.id);
      const h = r.here.find((x) => x.view !== 'ref');
      if (h) row.appendChild(el('button', { class: 'cb cont', type: 'button', tabindex: '-1', 'data-fk': 'nav-continue', onclick: () => navGo(s.id) }, `Continue: ${r.label} ›`));
    }
    return row;
  }

  // -- Ops: unresolved conditions (OPS.faults, 87b): C&W annunciations plus device conditions still observed; ACK never removes a condition from this list.
  const faultCache = new Map(), faultPending = new Set();
  function faultLabel(id) {
    const d = OPS.equip.get(id), doc = d && d.docTerminal ? OPS.term.get(d.docTerminal) : null;
    return { label: d ? d.label : null, room: d && d.location && d.location.room || null, doc: doc ? { id: doc.id, label: doc.label, where: [doc.area, doc.room].filter(Boolean).join(' / ') } : null };
  }
  function faultFieldFor(devId) {
    const dev = OPS.equip.get(devId);
    if (!dev) return null;
    const names = membersOf(dev, ['obs']).map((m) => m.name);
    return names.find((n) => /link|status|state/i.test(n)) || names[0] || null;
  }
  function faultCompose(raw) {
    const F = OPS.faults;
    const diag = F.fromOperations(raw.ops, (code) => (OPS.diag.get(code) || {}).title || code);
    const items = F.build({ active: raw.active, history: raw.history, diag, checks: raw.checks, label: faultLabel });
    return { items, diag, related: {}, adapter: {}, sampledAt: OPS.clock.t };
  }
  function faultRelatedRows(item) { return item && item.device && OPS.faults ? OPS.faults.related(item.device) : []; }
  function faultData(t) {
    const F = OPS.faults;
    if (!F) return null;
    const id = t.id, worker = H.simThread;
    if (worker && worker.mode === 'worker' && worker.ready && typeof worker.read === 'function') {
      const cached = faultCache.get(id) || null;
      if ((!cached || performance.now() - cached.at >= 900) && !faultPending.has(id)) {
        faultPending.add(id);
        const read = (path, args) => worker.read(path, args).then((value) => value, () => null);
        const observe = (dev, field) => (dev && field ? read('equip.observe', [dev, field, { terminal: id }]) : Promise.resolve(null));
        Promise.all([read('cw.active', []), read('cw.history', [30]), read('op.list', [])]).then(async ([active, history, ops]) => {
          const raw = { active: Array.isArray(active) ? active : null, history: Array.isArray(history) ? history : [], ops: Array.isArray(ops) ? ops : [], checks: {} };
          const devs = F.candidateDevices(F.fromOperations(raw.ops), 8);
          const got = await Promise.all(devs.map((d) => observe(d, faultFieldFor(d))));
          devs.forEach((d, i) => { if (got[i]) raw.checks[d] = { reachable: !!got[i].reachable, sample: got[i].sample || null, field: faultFieldFor(d) }; });
          const out = faultCompose(raw);
          out.ok = !!raw.active;
          const rel = out.items.slice(0, 6).map((it) => [it.key, faultRelatedRows(it)]);
          await Promise.all(rel.map(async ([key, rows]) => {
            out.related[key] = await Promise.all(rows.slice(0, 8).map(async (r) => { const o = await observe(r.device, r.field); return { row: r, reachable: !!(o && o.reachable), sample: o && o.sample || null }; }));
          }));
          // Note: category adapter views (thermal) answer by device id; unknown views read as null and the item shows no adapter card.
          await Promise.all(out.items.slice(0, 6).filter((it) => it.device).map(async (it) => { const e = await read('thermview.get', [it.device, id]); if (e) out.adapter[it.key] = e; }));
          out.at = performance.now();
          faultCache.set(id, out);
        }).finally(() => {
          faultPending.delete(id);
          completionRender(id, ['overview']);
        });
      }
      return cached;
    }
    const cached = faultCache.get(id) || null;
    if (cached && performance.now() - cached.at < 900) return cached;
    const raw = { active: safe(() => OPS.cw.active(), null), history: safe(() => OPS.cw.history(30), []) || [], ops: safe(() => OPS.op.list(), []) || [], checks: {} };
    for (const d of F.candidateDevices(F.fromOperations(raw.ops), 8)) {
      const dev = OPS.equip.get(d), field = faultFieldFor(d);
      if (dev && field) { const r = readField(id, dev, field); raw.checks[d] = { reachable: !!r.reach, sample: r.s || null, field }; }
    }
    const out = faultCompose(raw);
    out.ok = !!raw.active;
    for (const it of out.items.slice(0, 6)) {
      out.related[it.key] = faultRelatedRows(it).slice(0, 8).map((r) => { const dev = OPS.equip.get(r.device); const x = dev ? readField(id, dev, r.field) : { s: null, reach: false }; return { row: r, reachable: !!x.reach, sample: x.s || null }; });
    }
    for (const it of out.items.slice(0, 6)) {
      const e = it.device && OPS.thermview && OPS.thermview.get ? safe(() => OPS.thermview.get(it.device, id), null) : null;
      if (e) out.adapter[it.key] = e;
    }
    out.at = performance.now();
    faultCache.set(id, out);
    return out;
  }
  // Note: one measurement as one grid row: lead = equipment · field, body = value · source · observed, trail = age · quality (bold unless good).
  function sampleRow(label, o) {
    const s = o && o.sample;
    const body = s ? `${fmtVal(s.v)} · ${s.src || 'source not reported'} · ${fmtT(s.t)}` : (o && o.reachable === false ? 'Unknown' : '—');
    const trail = s ? fmtAge(OPS.age(s)) + ' · ' + s.quality : (o && o.reachable === false ? 'no path' : 'none');
    return OPS.grid.row(label, body, trail, { strong: s && s.quality === 'good' ? null : 'attention', cell: 'trail' });
  }
  // Note: returns the Active faults panels (list, selected condition, related measurements), top to bottom.
  function renderFaults(t, fd, redraw) {
    const sel = S(t.id), F = OPS.faults, G = OPS.grid;
    const TITLE = 'Active faults';
    if (!fd) return [G.panel(TITLE, [G.note('Reading current C&W and device state from the simulation.')])];
    if (!fd.ok) return [G.panel(TITLE, [G.note('Current C&W state is unavailable from the simulation.')])];
    const items = fd.items;
    // Note: a view older than 5 s says so instead of presenting its values as current.
    const stale = performance.now() - fd.at > 5000 ? G.row('Last sample', fmtT(fd.sampledAt), 'refresh pending', { strong: 'attention', cell: 'trail' }) : null;
    if (!items.length) return [G.panel(TITLE, [stale, G.note('No annunciated conditions and no reported device condition remain.')])];
    const selected = items.find((x) => x.key === sel.fault) || items[0];
    sel.fault = selected.key;
    const list = G.list(items.map((a) => G.row(fmtT(a.t), `${F.classText(a)} · ${F.headline(a)} · ${a.where || 'Location not reported'} · ${a.stateText}`, F.ackText(a), { item: 'fault:' + a.key, on: a.key === selected.key, strong: a.acked ? null : 'attention', cell: 'trail', onclick: () => { S(t.id).fault = a.key; redraw(); } })), { keep: 'fault-list', label: 'Active faults' });
    const chk = selected.check;
    const checkRow = !selected.device ? null : !chk
      ? G.row('Current check', `${selected.device} · no readable status field from this console`, 'Unknown', { strong: 'attention', cell: 'trail' })
      : chk.reachable
        ? G.row('Current check', `${selected.device}.${chk.field} · responding${chk.sample ? ' · sampled ' + fmtT(chk.sample.t) : ''}`, chk.sample ? chk.sample.quality : 'responding')
        : G.row('Current check', `${selected.device}.${chk.field} · no response from this console${chk.sample ? ' · last sample ' + fmtT(chk.sample.t) : ''}`, chk.sample ? 'no response' : 'Unknown', { strong: 'attention', cell: 'trail' });
    const doc = selected.doc;
    const trace = selected.diags.find((d) => d.run);
    const detail = G.panel(`${F.classText(selected)} · ${F.ackText(selected)}${selected.annunciated ? ' · annunciation active' : ''}`, [
      G.row('Condition', F.headline(selected), null),
      G.row(selected.state === 'present' ? 'Current' : selected.state === 'unknown' ? 'Current state' : 'Event report', selected.stateText, selected.state === 'unknown' ? 'Unknown' : null, { strong: selected.state === 'unknown' ? 'attention' : null, cell: 'trail' }),
      G.row('Source', `${selected.src || 'Unknown'} · observed ${fmtT(selected.t)}${selected.where ? ' · ' + selected.where : ''}`, null),
      selected.diags.map((d) => G.row(d.code, `${d.title || ''}${d.detail ? ' · ' + d.detail : ''}${d.device ? ' · reported by ' + d.device : ''}`, fmtT(d.t))),
      checkRow,
      selected.deviceLabel ? G.row('Location', `${selected.deviceLabel}${selected.where ? ' · ' + selected.where : ''}`, null) : null,
      doc ? G.row('Documentation', `${doc.label}${doc.where ? ' · ' + doc.where : ''}`, null) : null,
      trace ? G.buttons(G.button(`Open run trace ${trace.run}`, () => drill('runs', { run: trace.run }, { detail: true }))) : null,
    ], { accent: true });
    const out = [G.panel(TITLE, [stale, list]), detail];
    const adapter = fd.adapter[selected.key];
    if (adapter && H.opsThermalUi && typeof H.opsThermalUi.deviceCard === 'function') {
      const card = safe(() => H.opsThermalUi.deviceCard(adapter, { terminal: t.id }), null);
      if (card) out.push(card);
    } else if (adapter && Array.isArray(adapter.entries) && adapter.entries.length) {
      // Note: until the category card exists, show the adapter's own samples with source, age and quality.
      const rows = [];
      for (const e of adapter.entries) for (const [k, s] of Object.entries(e.samples || {})) rows.push(sampleRow(`${e.label || e.loop} · ${k}`, { reachable: s.reachable, sample: s.has ? { v: s.text || s.v, src: s.src, t: s.t, quality: s.quality } : null }));
      out.push(G.panel('Related measurements', rows));
    }
    out.push(G.panel('Related measurements', (fd.related[selected.key] || []).map((o) => sampleRow(o.row.label || `${o.row.device}.${o.row.field}`, o))));
    return out;
  }

  // -- Ops: subsystem overview from telemetry
  RENDER.overview = (main, t, full) => {
    if (!full && busy()) return;
    const sel = S(t.id), G = OPS.grid;
    sel.open = sel.open || {};
    const keep = main.scrollTop;
    main.innerHTML = '';
    const data = overviewData(t);
    const fd = faultData(t);
    const redraw = rowFocus(() => RENDER.overview(main, t, true));
    const panels = renderFaults(t, fd, redraw);
    let hist;
    // Note: V-029/V-067: no answer yet is a reading state; only an answer without a history list is unavailable.
    if (!data) hist = [G.note('Reading C&W history from the simulation.')];
    else if (!Array.isArray(data.history)) hist = [G.note('C&W history is unavailable from the simulation.')];
    // Note: an empty history omits the panel (no filler).
    else if (!data.history.length) hist = [];
    else {
      const activeById = new Map((Array.isArray(data.active) ? data.active : []).map((a) => [a.id, a]));
      const latestById = new Map();
      for (const h of data.history) if (h.id) latestById.set(h.id, h);
      hist = [G.list(data.history.slice(-12).reverse().map((h) => {
        const current = activeById.get(h.id), latest = latestById.get(h.id);
        const status = current ? `${current.acked ? 'Acknowledged' : 'Not acknowledged'} · ${current.cond ? 'condition present' : 'no continuous condition'}` : latest && latest.what === 'clear' ? 'Cleared' : 'Not active';
        const r = G.row(fmtT(h.t), `${h.what || 'event'} · ${h.title || h.code || h.id || 'C&W event'} · source ${h.src || (current && current.src) || h.terminal || 'not recorded'}`, statusNodes(status, current && !current.acked));
        r.setAttribute('data-event-id', h.id || '');
        return r;
      }), { keep: 'cw-history', label: 'Recent C&W history' })];
    }
    panels.push(G.panel('Recent C&W history', hist));
    const allWork = workRowsFor(t);
    const currentWork = Array.isArray(allWork) ? allWork.filter((r) => r.group !== 'recent') : [];
    if (!Array.isArray(allWork)) panels.push(G.panel('Current work', [G.note('Reading current procedure and work-order state from the simulation.')]));
    else if (!currentWork.length) panels.push(G.panel('Current work', [G.note('No work is running, queued or blocked.')]));
    else {
      panels.push(G.panel('Current work', [workRowsTable(currentWork, t, redraw)]));
      const selected = workDetailFor(t, data, S(t.id).work || workKey(currentWork[0]));
      if (selected) panels.push(workDetailCard(selected, t));
    }
    const pw = OPS.power && OPS.power.summary ? safe(() => OPS.power.summary(), null) : null;
    if (pw) panels.push(G.panel('Power bus summary', [G.row('Mode', pw.mode || '—', null), G.row('PV', fmtVal(pw.pvMW) + ' MW', null), G.row('Load', fmtVal(pw.loadMW) + ' MW', null), G.row('Battery', fmtVal(pw.batteryMW) + ' MW', 'SOC ' + fmtVal(pw.socPct) + ' %'), G.row('Fuel cell', fmtVal(pw.fuelCellMW) + ' MW', null)]));
    const bySub = new Map();
    // Note: physical controls have their own records (Controls view); the overview lists plant telemetry.
    for (const d of OPS.equip.list()) { if (d.control) continue; const k = d.subsystem || 'other'; if (!bySub.has(k)) bySub.set(k, []); bySub.get(k).push(d); }
    const rows = [];
    for (const [sub, devs] of [...bySub].sort((a, b) => a[0].localeCompare(b[0]))) {
      let nReach = 0, nBad = 0;
      const sub2 = [];
      for (const d of devs) {
        const obs = membersOf(d, ['obs']);
        let reachD = false;
        for (const m of obs) {
          const { s, reach } = readField(t.id, d, m.name);
          reachD = reachD || reach;
          if (!s || s.quality !== 'good') nBad++;
          if (sel.open[sub]) sub2.push(G.row(d.id + '.' + m.name, s ? `${fmtVal(s.v)} · ${s.src || '—'}` : '—', s ? fmtAge(OPS.age(s)) + ' · ' + s.quality : 'none', { indent: 1, strong: s && s.quality === 'good' ? null : 'attention', cell: 'trail' }));
        }
        if (reachD || !obs.length) nReach++;
      }
      const head = G.row(sub, `${devs.length} units · ${nReach} responding`, nBad ? `${nBad} not current` : null, { item: 'sub:' + sub, strong: nBad ? 'attention' : null, cell: 'trail', onclick: () => { sel.open[sub] = !sel.open[sub]; redraw(); } });
      head.setAttribute('aria-expanded', sel.open[sub] ? 'true' : 'false');
      rows.push(head, ...sub2);
    }
    panels.push(G.panel('Subsystems · measurements by source', rows.length ? [G.list(rows, { keep: 'sub-list', tall: true, label: 'Subsystems' })] : [G.note('No equipment registrations reachable from this console.')]));
    main.appendChild(G.stack(panels));
    main.scrollTop = keep;
  };

  // Note: shared read-only Work rows come from OPS.work (87w-ops-work.js): press event -> installed binding -> caller run -> accepted order -> executor; category-neutral, never the newest robot job.
  const workCache = new Map(), workPending = new Set();
  function workModelRows(t) {
    const worker = H.simThread;
    if (worker && worker.mode === 'worker' && worker.ready && typeof worker.readSnapshot === 'function') {
      const c = workCache.get(t.id) || null;
      if ((!c || performance.now() - c.at >= 900) && !workPending.has(t.id)) {
        workPending.add(t.id);
        worker.readSnapshot('work.list', [{ terminal: t.id }]).then((r) => { workCache.set(t.id, { rows: Array.isArray(r.value) ? r.value : null, at: performance.now(), sampledAt: r.sampledAt }); }, () => {}).finally(() => {
          workPending.delete(t.id);
          completionRender(t.id, ['overview', 'work', 'runs']);
        });
      }
      return c ? c.rows : null;
    }
    return OPS.work && OPS.work.list ? safe(() => OPS.work.list({ terminal: t.id }), null) : null;
  }
  function workRowsFor(t) { return workModelRows(t); }
  function workKey(row) { return row && (row.operationId || row.eventId || row.runId) || null; }
  function workDetailFor(t, data, id) {
    const rows = workRowsFor(t) || [];
    return rows.find((row) => row.operationId === id || row.eventId === id || workKey(row) === id) || null;
  }
  function workRows(terminalId) {
    const t = OPS.term.get(terminalId);
    return t ? workRowsFor(t) : null;
  }
  function workDetail(terminalId, operationId) {
    const t = OPS.term.get(terminalId);
    return t ? workDetailFor(t, null, operationId) : null;
  }
  OPS.ui.fmtDur = fmtDur;
  OPS.ui.fmtAge = fmtAge;
  OPS.ui.workRows = workRows;
  OPS.ui.workDetail = workDetail;
  // Note: one text map per row feeds both the first render and the in-place 1 Hz patch, so focus, selection and scroll survive refreshes.
  function workFields(row) {
    const F = {};
    const age = (x) => (x && Number.isFinite(x.sampledAt) ? fmtAge(OPS.clock.t - x.sampledAt) : '—');
    F.name = row.label || 'Work request';
    F.order = row.operationId ? row.operationId : 'No work order reported' + (row.eventId ? ' · event ' + row.eventId : '');
    F.status = (row.statusLabel || 'Unknown') + (row.operationStatus ? ' · operation ' + row.operationStatus : '');
    F.inputs = (row.inputs || []).map((i) => `${i.label}: ${i.text}${i.ref && i.ref !== i.text ? ' (' + i.ref + ')' : ''}`).join(' · ') || (row.kind === 'event' ? 'None accepted yet' : 'None reported');
    const loc = row.location;
    F.executor = row.executorId
      ? `${row.executorLabel || row.executorId}${row.executorKind ? ' (' + row.executorKind + ')' : ''} · ${loc ? (loc.current ? '' : 'Last sample · ') + loc.text + ' · ' + age(loc) + ' ago' : 'Unknown location'}`
      : 'None reported';
    F.time = row.createdAt === null || row.createdAt === undefined ? 'Unknown' : `${fmtT(row.createdAt)} · ${row.elapsedSeconds === null ? 'elapsed unavailable' : fmtDur(row.elapsedSeconds)}`;
    F.estimate = Number.isFinite(row.estimatedRemainingSeconds) ? 'About ' + fmtDur(row.estimatedRemainingSeconds) : 'Completion time unavailable';
    if (row.progress) F.estimate += ' · ' + [row.progress.label, row.progress.done !== undefined ? fmtVal(row.progress.done) + (row.progress.of !== undefined ? ' of ' + fmtVal(row.progress.of) : '') + ' ' + (row.progress.unit || '') : Number.isFinite(row.progress.fraction) ? Math.round(row.progress.fraction * 100) + ' %' : ''].filter(Boolean).join(' ');
    if (row.runId || row.callerStatus) {
      F.caller = `${row.programId || 'program unknown'} r${row.revision === null || row.revision === undefined ? '?' : row.revision} · ${row.runId || 'run unknown'} · ${String(row.callerStatus || 'unknown').toUpperCase()}${row.callerStep !== null && row.callerStep !== undefined ? ' · step ' + String(row.callerStep).padStart(3, '0') : ''}${row.callerTimeoutSeconds ? ' · waits at most ' + fmtDur(row.callerTimeoutSeconds) + ' (a timeout, not an estimate)' : ''}${row.callerDeadline ? ' · until ' + fmtT(row.callerDeadline) : ''}${row.callerTimedOut ? ' · CALLER TIMED OUT — work continues' : ''}`;
    } else F.caller = 'No caller run reported';
    const res = row.errorCode ? `${row.errorCode} · ${row.errorDetail || 'failure detail unavailable'}` : row.cause ? row.cause : row.result ? (typeof row.result === 'string' ? row.result : safe(() => JSON.stringify(row.result), 'Recorded result')) : row.state === 'completed' ? 'Completed · no result detail recorded' : 'No result reported yet';
    F.result = res;
    F.origin = `${row.startControl ? (row.startControl.event || 'event') + ' · ' : ''}${row.eventId || 'event unknown'} → ${row.bindingId ? row.bindingId + (row.bindingRevision === null || row.bindingRevision === undefined ? '' : ' r' + row.bindingRevision) : 'no binding'} → ${row.programId ? row.programId + ' r' + row.revision : 'no procedure'}${row.runId ? ' → ' + row.runId : ''}${row.operationId ? ' → ' + row.operationId : ''}${row.jobRunId ? ' → job run ' + row.jobRunId : ''}`;
    F.wait = row.jobWait ? `Job program ${row.jobRunId || ''} step ${String(row.jobWait.step).padStart(3, '0')} since ${fmtT(row.jobWait.since)}: ${row.jobWait.text}` : '';
    F.start = row.startControl ? `${row.startControl.label}${row.startControl.where ? ' — ' + row.startControl.where : ''} · ${row.startControl.id}` : row.kind === 'event' ? 'Unknown' : 'Automatic start (no physical control)';
    F.abort = row.abort && ['requested', 'queued', 'working', 'blocked'].includes(row.state) ? row.abort.label : '';
    const fu = row.followUps;
    F.followups = fu ? [...fu.started.map((x) => `${x.program || 'program'} (${x.outcome}) → ${x.runId || 'not started'}${x.runStatus ? ' ' + String(x.runStatus).toUpperCase() : ''}${x.error ? ' · ' + x.error : ''}`), ...fu.waiting.map((x) => `Installed: ${x.program} starts when this order reports DONE`)].join(' · ') : '';
    return F;
  }
  // Note: G20.2 chain: trigger, run, work order, effect, top to bottom; every key keeps its data-wf cell so the 1 Hz patch updates text in place.
  const WORK_ORDER = [['start', 'Trigger'], ['origin', 'Event'], ['caller', 'Run'], ['wait', 'Run waits'], ['order', 'Work order'], ['status', 'Status'], ['inputs', 'Accepted inputs'], ['executor', 'Executor'], ['time', 'Started'], ['estimate', 'Progress'], ['result', 'Effect'], ['followups', 'Follow-up'], ['abort', 'Stop']];
  function workSig(rows) { return rows.map((r) => workKey(r) + ':' + r.group).join('|'); }
  function workDetailSig(row) { return [workKey(row), row.next ? row.next.text : '', row.controlId, row.bindingProgramId, row.programId, (row.timeline || []).map((x) => x.key + x.state).join(','), (row.conditions || []).map((c) => c.id + c.state).join(','), Object.keys(workFields(row)).filter((k) => workFields(row)[k]).join(',')].join('|'); }
  const failedState = (s) => s === 'failed' || s === 'blocked';
  // Note: phases and conditions read as rows below the work order, in time order.
  function workTimelineRows(row) {
    const GL = { completed: 'done', current: 'now', blocked: 'blocked', pending: 'pending', failed: 'failed' };
    return row.timeline.map((x) => OPS.grid.row(GL[x.state] || x.state, x.label + (x.error ? ' · ' + x.error : ''), null, { wide: true, strong: failedState(x.state) ? 'attention' : null, cell: 'lead', muted: x.state === 'pending' ? 'body' : null, indent: 1 }));
  }
  function workRowsTable(rows, t, rerender) {
    const G = OPS.grid;
    return G.list(rows.map((row) => {
      const key = workKey(row), selected = S(t.id).work === key;
      const r = G.row(fmtT(row.createdAt), row.label, null, { item: 'work:' + key, on: selected, opens: true, cls: 'under', onclick: () => { S(t.id).work = key; rerender(); } });
      setStatus(r.querySelector('.trail'), row.statusLabel || 'Unknown', failedState(row.state));
      r.querySelector('.trail').setAttribute('data-wf', 'status:' + key);
      return r;
    }), { keep: 'work-list-' + (rows[0] ? rows[0].group : ''), tall: rows.length > 5, label: 'Work' });
  }
  // Note: one helper for every read-only binding reference (Work card, Controls record): `Binding · <id> r<rev> · Edit on Ops tablet (Q) at <control place>`.
  function bindingRow(id, rev) {
    const G = OPS.grid, T = OPS.tablet, P = prog();
    const g = P && P.get ? safe(() => P.get(id), null) : null;
    const r = rev !== undefined && rev !== null ? rev : g && g.active ? g.active.rev : null;
    const hint = T && T.editHint ? safe(() => T.editHint(id), null) : null;
    const b = G.row('Binding', [G.ref(id), (r !== null ? ' r' + r : '') + ' · ' + (hint || 'Edit on Ops tablet (Q) at the control')], null, { wide: true });
    b.setAttribute('data-binding', id);
    return b;
  }
  function workDetailCard(row, t) {
    const G = OPS.grid;
    const F = workFields(row);
    // Note: opening the detail of a control's work stops that control's local pulse (presentation acknowledgement only, G4).
    if (row.controlId && OPS.panelControls && OPS.panelControls.acknowledgeView) safe(() => OPS.panelControls.acknowledgeView(row.controlId));
    const rows = [];
    for (const [k, name] of WORK_ORDER) {
      if (!F[k]) continue;
      const r = G.row(name, k === 'status' ? '' : F[k], null, { wide: true });
      if (k === 'status') setStatus(r.children[1], F[k], failedState(row.state));
      r.children[1].setAttribute('data-wf', k);
      rows.push(r);
      if (k === 'status' && row.timeline && row.timeline.length) rows.push(...workTimelineRows(row));
    }
    // Note: conditions print in array order (dependents first); each names its own ids as refs: the CLOSE control, the retrip error code, the parts and circuits it checks.
    for (const c of row.conditions || []) {
      const txt = `${c.label}${c.detail ? ' — ' + c.detail : ''}${c.source ? ' · source ' + c.source : ''}${Number.isFinite(c.sampledAt) ? ' · ' + fmtT(c.sampledAt) : ''}`;
      const ids = [c.control && c.control.id, c.retrip && c.retrip.code, ...(c.parts || []), ...(c.circuits || [])].filter((x, i, a) => typeof x === 'string' && x && a.indexOf(x) === i && !txt.includes(x));
      const cr = G.row(c.state === 'met' ? 'Met' : c.state === 'unmet' ? 'Not met' : 'Unknown', ids.length ? [txt, ' · ', ids.slice(0, 6).flatMap((x, i) => (i ? [' · ', G.ref(x)] : [G.ref(x)])), ids.length > 6 ? ' and ' + (ids.length - 6) + ' more' : ''] : txt, null, { wide: true, strong: c.state === 'unmet' ? 'attention' : null, cell: 'lead' });
      cr.setAttribute('data-condition', c.id || '');
      rows.push(cr);
    }
    // Note: the one Next line of the card (C-003 AC7, strong 'next'), then the ids it names as refs (control, panel, binding, error).
    const nx = row.next || null;
    if (nx && nx.text) {
      const nr = G.row('Next', nx.text, null, { wide: true, strong: 'next' });
      nr.setAttribute('data-next', '');
      rows.push(nr);
      const via = [nx.control, nx.panel, nx.binding, nx.error, nx.then].filter((x, i, a) => x && typeof x === 'string' && a.indexOf(x) === i);
      if (via.length) rows.push(G.row('Via', via.flatMap((x, i) => (i ? [' · ', G.ref(x)] : [G.ref(x)])), null, { wide: true, muted: 'body' }));
    }
    // Note: E-047: a binding is a read-only reference here, with where it is edited (the Ops tablet at its control).
    if (row.bindingProgramId) rows.push(bindingRow(row.bindingProgramId, row.bindingRevision));
    const btns = [];
    if (row.controlId) {
      const localRec = OPS.consoles && OPS.consoles.controlRecord ? safe(() => OPS.consoles.controlRecord(row.controlId), null) : null;
      const where = row.startControl && row.startControl.where || localRec && localRec.where || (localRec && localRec.progTerms || []).map(termWhere).join(' · ') || 'Location unavailable';
      if (hasView(t, 'controls')) btns.push(G.button(`Control record · location: ${where}`, () => drill('controls', { ctl: row.controlId, cf: '', cfold: true })));
    }
    const list = prog() ? safe(() => prog().list(t.id), []) || [] : [];
    if (t.role === 'prog' && row.programId && list.some((p) => p.id === row.programId)) btns.push(G.button('Inspect procedure', () => drill('editor', { prog: row.programId, pgctl: row.controlId || null, bind: row.bindingProgramId || null, node: 'procedure', nodeSet: row.programId, diags: null, save: null })));
    if (btns.length) rows.push(G.buttons(...btns));
    const pn = G.panel(F.name, rows, { keep: true, accent: failedState(row.state) });
    pn.setAttribute('data-work-detail', workKey(row)); pn.setAttribute('data-sig', workDetailSig(row));
    return pn;
  }
  // Note: in-place patch of the changing text fields; returns false when the structure changed and the caller must rebuild.
  function patchWork(main, rows, t) {
    const sig = workSig(rows);
    if (main.getAttribute('data-work-sig') !== sig || !main.querySelector('[data-wf]')) return false;
    for (const row of rows) {
      const cell = main.querySelector(`[data-wf="status:${workKey(row)}"]`);
      if (cell) setStatus(cell, row.statusLabel || 'Unknown', failedState(row.state), true);
    }
    const sel = S(t.id).work || workKey(rows[0]);
    const row = rows.find((r) => workKey(r) === sel) || null;
    const card = main.querySelector('[data-work-detail]');
    if (!row || !card) return !row && !card;
    if (card.getAttribute('data-work-detail') !== workKey(row) || card.getAttribute('data-sig') !== workDetailSig(row)) return false;
    const F = workFields(row);
    for (const [k] of WORK_ORDER) { const e = card.querySelector(`[data-wf="${k}"]`); if (!e) continue; if (k === 'status') setStatus(e, F[k], failedState(row.state), true); else if (e.textContent !== OPS.grid.nb(F[k])) e.textContent = OPS.grid.nb(F[k]); }
    return true;
  }
  RENDER.work = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid;
    const rows = workRowsFor(t);
    // Note: unchanged structure: patch the changing fields in place so focus, selection and scroll stay put.
    if (!full && rows && rows.length && main.getAttribute('data-work-view') === t.id && patchWork(main, rows, t)) return;
    const keep = main.scrollTop;
    main.innerHTML = '';
    main.setAttribute('data-work-view', t.id);
    main.setAttribute('data-work-sig', rows ? workSig(rows) : '');
    const panels = [];
    if (!rows) panels.push(G.panel('Work', G.note('Reading work orders from the simulation.')));
    else {
      const rerender = rowFocus(() => RENDER.work(main, t, true));
      for (const [group, title, none] of [['attention', 'Needs attention', null], ['current', 'Current work', 'No current work is reported at this terminal.'], ['recent', 'Recent work', null]]) {
        const part = rows.filter((r) => r.group === group);
        if (!part.length && !none) continue;
        panels.push(G.panel(title, part.length ? workRowsTable(part, t, rerender) : G.note(none), { accent: group === 'attention', sec: 'work-' + group }));
      }
      const selected = workDetailFor(t, null, S(t.id).work || workKey(rows[0]));
      if (selected) panels.push(workDetailCard(selected, t));
    }
    const bottom = el('div', { 'data-work-bottom': '' });
    workBottom(bottom, t);
    main.appendChild(G.stack(...panels, bottom));
    main.scrollTop = keep;
  };
  // Note: equipment context below the generic rows is mounted once from the thermal view module (it self-refreshes at most once a second while attached); no Loop B literals here.
  function workBottom(main, t) {
    const T = H.opsThermalUi;
    if (!T || typeof T.mount !== 'function') return;
    if ((t.caps || []).includes('robotics')) main.appendChild(T.mount(t.id, { view: 'links' }));
    if (t.role === 'ops' || t.role === 'altops' || (t.caps || []).includes('thermal')) main.appendChild(T.mount(t.id, { view: 'diagnosis' }));
  }
  // -- runs and traces (Ops: all runs; programming terminals: runs of listed programs)
  // Note: provenance of an event (the tablet model words it: pressed on the tablet from a terminal, or at the plate).
  const evProv = (ev) => (ev && OPS.tablet && OPS.tablet.provenance ? safe(() => OPS.tablet.provenance(ev), null) : null);
  // Note: a trace reads like a work chain: run and origin first, then the causal chain, the work it produced, the diagnostic, and the step trace last.
  function traceBlock(r, tid) {
    const G = OPS.grid;
    const dg = r.diag && typeof r.diag === 'object' ? r.diag : null;
    const code = dg ? dg.code : r.diag || null;
    const def = code ? OPS.diag.get(code) : null;
    const failStep = dg && dg.step !== undefined ? dg.step : r.step;
    const failEntry = (r.trace || []).slice().reverse().find((x) => x.diag || x.kind === 'error' || x.kind === 'fail');
    const R = (lead, body, o) => G.row(lead, body, null, Object.assign({ wide: true }, o));
    const head = [];
    head.push(R('Run', `${r.id} · source ${r.program} r${r.rev === undefined ? '?' : r.rev}`));
    head.push(R('Status', [...statusNodes(String(r.status || '').toUpperCase(), r.status === 'failed'), ` · started ${fmtT(r.started)}${r.ended !== undefined && r.ended !== null ? ' · ended ' + fmtT(r.ended) : ''}`]));
    // Note: provenance (spec §12.3): originating event, its source control or equipment, the binding or trigger and its revision, or the calling run.
    const og = r.origin || null;
    if (og && (og.event || og.source || og.binding || og.trigger)) {
      const ev = og.event && OPS.events && OPS.events.get ? OPS.events.get(og.event) : null;
      head.push(R('Origin', `${[og.name || (ev && ev.event) || null, og.source || (ev && ev.source) || null].filter(Boolean).join(' · ') || '—'}${og.binding ? ' · binding ' + og.binding : og.trigger ? ' · trigger ' + og.trigger : ''}${og.rev ? ' r' + og.rev : ''}${og.event ? ' · ' + og.event : ''}${evProv(ev) ? ' · ' + evProv(ev) : ''}`));
    } else if (r.parent) head.push(R('Origin', `RUN from ${r.parent}`));
    else if (r.by) head.push(R('Origin', String(r.by)));
    // Note: a Step line only for a failure/stop (with its instruction) or the step a live run is at.
    const live = r.status === 'running' || r.status === 'waiting';
    if (failStep !== undefined && failStep !== null && (failEntry || live || r.status === 'failed' || r.status === 'stopped')) {
      const cur = live ? (r.trace || []).slice().reverse().find((x) => x.step !== undefined && x.step !== null && String(x.step) === String(r.step)) : failEntry;
      head.push(R(live ? (r.status === 'waiting' ? 'Waiting at' : 'At step') : 'Step', `${String(failStep).padStart(3, '0')}${cur && cur.text ? ': ' + cur.text : ''}`));
    }
    const panels = [G.panel('Run', head, { accent: live || r.status === 'failed' })];
    // Note: the navigable causal chain (event → binding → runs → commands → controllers) from LANG, when it holds this run.
    const chain = OPS.runs && OPS.runs.chainLines ? safe(() => OPS.runs.chainLines(r.id), []) || [] : [];
    if (chain.length > 1) panels.push(G.panel('Causal chain', [G.code(chain.join('\n'))]));
    const terminal = OPS.term.get(tid);
    const relatedWork = terminal ? (workRowsFor(terminal) || []).find((w) => w.runId === r.id || w.jobRunId === r.id) : null;
    if (relatedWork) panels.push(workDetailCard(relatedWork, terminal));
    // Note: no terminal stop: work is cancelled through its physical control or automatic condition and the installed logic (spec §12.5).
    if (code) {
      const refs = (dg && dg.refs && dg.refs.length ? dg.refs : def ? def.refs : []) || [];
      const target = dg ? dg.device || dg.target : null;
      // Note: diag.docTerminal may be an id or a printed label; resolve both to terminal ids so each location prints once.
      const docs = [...new Set([...(dg && dg.docTerminal ? [dg.docTerminal] : []), ...docTerminalsFor(refs, target)].map(termIdOf))];
      panels.push(G.panel('Diagnostic', [R('Code', `${code} · ${def ? def.title : dg && dg.title ? dg.title : ''}`), target ? R('Target', target) : null, dg && dg.id ? R('Diagnostic', dg.id + ' · ' + fmtT(dg.t)) : null, refs.length ? R('References', refs.join(' · ')) : null, docs.length ? R('Documentation', docs.map(termWhere).join(' · ')) : null], { accent: true }));
    }
    const tr = r.trace || [];
    panels.push(G.panel('Execution trace', tr.slice(-60).map((x) => {
      const d = x.diag ? (typeof x.diag === 'object' ? x.diag.code + (x.diag.id ? ' · ' + x.diag.id : '') : x.diag) : '';
      const body = (x.step !== undefined && x.step !== null ? String(x.step).padStart(3, '0') + ' · ' : '') + (x.kind && !String(x.text || '').toUpperCase().startsWith(x.kind.toUpperCase()) ? x.kind.toUpperCase() + ' ' : '') + (x.text || '')
        + (x.detail ? ' · ' + (typeof x.detail === 'string' ? x.detail : safe(() => JSON.stringify(x.detail), '')) : '') + (x.op ? ' · op ' + (x.op.id || x.op) : '');
      return G.row(fmtT(x.t), body, d, { strong: x.diag ? 'attention' : null, cell: 'trail' });
    })));
    return G.stack(...panels);
  }
  RENDER.runs = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid;
    const data = overviewData(t);
    const R = runs();
    const workerReady = H.simThread && H.simThread.mode === 'worker' && H.simThread.ready;
    if (workerReady && !data) {
      main.innerHTML = '';
      main.appendChild(G.stack(G.panel(t.role === 'prog' ? 'Runs of procedures held here' : 'Traces · runs of all controllers', G.note('Reading current controller runs from the simulation worker.'))));
      return;
    }
    if (!data && !R) return unavailable(main, 'Controller execution records unavailable');
    const sel = S(t.id);
    const keep = main.scrollTop;
    let list = data && Array.isArray(data.runs) ? data.runs.slice() : safe(() => R.list({ limit: 60 }), []) || [];
    if (t.role === 'prog') {
      const P = prog();
      const mine = P ? new Set((safe(() => P.list(t.id), []) || []).map((p) => p.id)) : null;
      if (mine) list = list.filter((r) => mine.has(r.program) || r.terminal === t.id);
    }
    list = list.slice().sort((a, b) => (b.started || 0) - (a.started || 0));
    main.innerHTML = '';
    const title = t.role === 'prog' ? 'Runs of procedures held here' : 'Traces · runs of all controllers';
    if (!list.length) { main.appendChild(G.stack(G.panel(title, G.note('No runs recorded.')))); return; }
    if (!sel.run || !list.some((r) => r.id === sel.run)) sel.run = ((list.find((r) => r.status === 'running' || r.status === 'waiting')) || list.find((r) => r.status === 'failed') || list[0]).id;
    const lst = G.list(list.map((r) => G.row(fmtT(r.started), `${r.id} · ${r.program} r${r.rev}${r.diag ? ' · ' + (r.diag.code || r.diag) : ''}`, r.status, { item: 'run:' + r.id, on: r.id === sel.run, opens: true, strong: r.status === 'failed' ? 'attention' : null, cell: 'trail', onclick: rowFocus(() => { sel.run = r.id; RENDER.runs(main, t, true); }) })), { keep: 'runs-list', label: 'Runs' });
    const cur = list.find((r) => r.id === sel.run) || safe(() => R && R.get(sel.run), null);
    const detail = el('div', { tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'run-detail', 'aria-label': 'Run trace' }, cur ? traceBlock(cur, t.id) : null);
    main.appendChild(G.stack(G.panel(title, [lst]), detail));
    main.scrollTop = keep;
  };

  // -- diagnostics log (stable code + execution id + time)
  RENDER.diag = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid;
    const keep = main.scrollTop;
    let log = OPS.diag.log();
    if (t.role === 'prog') {
      const devs = new Set(OPS.equip.list((e) => t.caps.includes(e.subsystem)).map((e) => e.id));
      const P = prog();
      const mine = P ? new Set((safe(() => P.list(t.id), []) || []).map((p) => p.id)) : new Set();
      log = log.filter((d) => d.terminal === t.id || devs.has(d.device) || mine.has(d.program));
    }
    log = log.slice(-150).reverse();
    main.innerHTML = '';
    if (!log.length) { main.appendChild(G.stack(G.panel('Diagnostics log', G.note('No diagnostics logged.')))); return; }
    const R = runs();
    const rows = log.map((d) => {
      // Note: Enter (or a click) on an entry with an execution opens that run's trace.
      const hasRun = !!(d.run && R && safe(() => R.get(d.run), null));
      const origin = [d.run, d.program ? d.program + (d.rev !== undefined && d.rev !== null ? ' r' + d.rev : '') : null, d.step !== undefined && d.step !== null ? 'step ' + String(d.step).padStart(3, '0') : null, d.terminal ? termLabel(d.terminal) : null].filter(Boolean).join(' · ');
      return G.row(fmtT(d.t), `${d.code} · ${d.title || d.id}${d.detail ? ' · ' + d.detail : ''}${d.device ? ' · ' + d.device : ''}${origin ? ' · ' + origin : ''}`, hasRun ? 'Enter: Trace' : null, { item: 'diag:' + d.id, on: S(t.id).diagFocus === d.id, opens: hasRun, onclick: hasRun ? () => drill('runs', { run: d.run }, { detail: true }) : null });
    });
    main.appendChild(G.stack(G.panel('Diagnostics log', [G.list(rows, { keep: 'diag-list', tall: true, label: 'Diagnostics' })], { accent: true })));
    main.scrollTop = keep;
  };

  // -- caution and warning (90-ops-cw): annunciated alarms with class, location, source sensor, time and acknowledge state
  const CW_CLS = { emergency: 'EMERGENCY', warning: 'WARNING', caution: 'CAUTION' };
  const cwApi = () => (OPS.cw && OPS.cw.active ? OPS.cw : null);
  // Note: the C&W acknowledge push-button fitted on each routine console desk (95-ops-controls places them, 90-ops-cw binds them).
  const CW_ACK = { 'term.ops.main': 'cw.ack.ops_main', 'term.ops.alt': 'cw.ack.ops_alt', 'term.ops.haven': 'cw.ack.haven_a' };
  function cwReach(t) { return !!(t && OPS.equip.get('cw.system') && reachable(t.node, 'cw.system')); }
  function updateCwStrip() {
    const b = ui.cws;
    if (!b || !ui.open) return;
    const CW = cwApi(), t = OPS.term.get(ui.open);
    const L = CW && CW.line ? safe(() => CW.line(), null) : null;
    const sig = L ? [L.cls, L.flash, L.text, L.count, L.unacked].join('|') : '';
    if (sig === ui.cwSig) return;
    ui.cwSig = sig;
    b.className = 'cws' + (L ? ' on cw-' + L.cls + (L.flash ? ' flash' : '') : '');
    b.innerHTML = '';
    if (!L) return;
    b.appendChild(el('span', null, L.text));
    b.appendChild(el('span', { class: 'n' }, (L.count > 1 ? L.count + ' active · ' : '') + (L.unacked ? L.unacked + ' not acknowledged' : 'all acknowledged · not cleared'), b.tagName === 'BUTTON' && t ? el('span', { class: 'khint' }, ' · K: C&W') : null));
  }
  RENDER.cw = (main, t, full) => {
    if (!full && busy()) return;
    const keep = main.scrollTop, G = OPS.grid;
    const CW = cwApi();
    main.innerHTML = '';
    const TITLE = 'Caution & warning · ship-wide annunciator';
    const only = (text) => main.appendChild(G.stack(G.panel(TITLE, [G.row('System', text, null, { strong: 'attention', cell: 'body' })])));
    if (!CW) { only('Caution and warning system not installed.'); return; }
    const st = safe(() => CW.status(), null);
    if (!st || !st.alive) { only('C&W system not responding (no supply, battery exhausted).'); return; }
    if (!cwReach(t)) { only('No network path from this console to cw.system.'); return; }
    const list = safe(() => CW.active(), []) || [];
    const unacked = list.filter((a) => !a.acked);
    // Note: §12.3: acknowledging is a physical action: the desk's C&W ACKNOWLEDGE button fires its event and the installed binding decides.
    const ackId = CW_ACK[t.id] || null;
    const ackRec = ackId ? OPS.consoles.controlRecord(ackId) : null;
    const head = [
      G.row('Not acknowledged', String(unacked.length), null, { strong: unacked.length ? 'attention' : null, cell: 'body' }),
      G.row('Supply', 'supply ' + st.supply + ' · battery ' + Math.round(st.battery * 100) + ' %', null),
      G.row('Acknowledge', ackRec ? `acknowledge with the ${ackRec.label || ackId} button on this desk (${ackId}${ackRec.bindings.length ? ' · binding ' + ackRec.bindings.map((b) => b.entry || b.program).join(', ') : ' · no binding installed'})` : 'no acknowledge control fitted at this console', null),
    ];
    // Note: C12-CORE for C12-FLIGHT: the desk ACK key is the physical cw.ack.* push-button (same control identity); its event reaches cw_acknowledge only through the installed binding.
    if (ackRec && OPS.controls && OPS.controls.get(ackId)) {
      head.push(G.buttons(el('button', { class: 'b', 'data-sk': 'k', 'data-sl': 'ACK', 'data-autofocus': '', onclick: () => {
        const ev = safe(() => OPS.controls.press(ackId, { terminal: t.id, by: 'player' }, { hold: false }), null);
        flash(ev ? `${ackId} PRESSED · ${ev.id} · ${ev.status === 'delivered' ? 'delivered to ' + (ev.delivered || []).map((d) => d.program || d.sub).join(', ') : ev.status === 'no-receiver' ? 'no binding installed · nothing started' : ev.reason || ev.status}` : 'no contact');
        RENDER.cw(main, t, true);
      } }, 'ACKNOWLEDGE')));
    }
    if (!list.length) head.push(G.note('No alarm annunciated. Advisories are in Diagnostics.'));
    // Note: the lamp is the exempt annunciator colour (G20.1); state is the trail word, bold while not acknowledged.
    const alarms = list.map((a) => G.row([el('span', { class: 'cwlamp l-' + a.cls + (a.acked ? '' : ' flash') }), CW_CLS[a.cls]], `${a.title} · ${a.where || 'location not reported'} · source ${a.src || 'not reported'} · since ${fmtT(a.t)}`, [a.acked ? 'acknowledged' + (a.ackBy ? ' · ' + termLabel(a.ackBy) : '') : G.strong('attention', 'Not acknowledged'), a.cond ? '' : ' · condition cleared'], { item: 'cw:' + a.id, on: S(t.id).cwFocus === a.id }));
    const hist = (safe(() => CW.history(30), []) || []).slice().reverse();
    main.appendChild(G.stack(
      G.panel(TITLE, [head, alarms.length ? G.list(alarms, { keep: 'cw-active', label: 'Active alarms' }) : null], { accent: unacked.length > 0 }),
      G.panel('Annunciator log', hist.length ? [G.code(hist.map((h) => `${fmtT(h.t)}  ${String(h.what).padEnd(8)} ${(h.cls ? CW_CLS[h.cls] : '').padEnd(9)} ${h.title || h.id || ''}${h.where ? ' · ' + h.where : ''}${h.terminal ? ' · ' + termLabel(h.terminal) : ''}`).join('\n'))] : []),
      G.panel(null, [G.note('Thresholds, inhibits and power: CW-SYSTEM (documentation index). Annunciation policy is a program (CW_CTL), edited and saved at the life support or sector computers programming terminals.')])));
    main.scrollTop = keep;
  };

  // -- contact opportunities
  RENDER.contacts = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid;
    main.innerHTML = '';
    const TITLE = 'Contact opportunities · computed from the current trajectory';
    const F = OPS.flight && OPS.flight.windows ? OPS.flight : null;
    if (!F) { main.appendChild(G.stack(G.panel(TITLE, [G.note('Contact planning service not responding.')]))); return; }
    const ws = safe(() => F.windows(6), []) || [];
    const now = OPS.clock.t;
    // Note: listed passes are numbered in order; the planner's window id (which skips infeasible passes) stays in the tooltip.
    const rows = ws.map((w, wi) => {
      const st = !w.feasible ? 'unreachable' : now < w.open ? 'forecast' : now <= w.close ? 'open' : 'closed';
      return G.row('Pass ' + (wi + 1), `${w.endpoint || '—'} · opens ${fmtT(w.open)} · closes ${fmtT(w.close)}`, st + (st === 'forecast' ? ' · in ' + fmtDur(w.open - now) : st === 'open' ? ' · closes in ' + fmtDur(w.close - now) : ''), { item: 'cw:' + w.id, tip: 'planner window ' + w.id });
    });
    const fst = OPS.flight.state ? safe(() => OPS.flight.state(), null) : null;
    // Note: C-015: one derived reception status line with its phases in order; it reads state and starts nothing.
    const rcp = OPS.reception ? safe(() => OPS.reception.status(), null) : null;
    const rrows = rcp ? [G.row('Status', rcp.line, null), G.row('Phases', rcp.phases.map((p) => (p.state === 'current' || p.state === 'failed' ? '[' + p.label + ']' : p.label)).join(' › '), null)].concat(rcp.last ? [G.row('Last reception', rcp.last.recordId, String(rcp.last.state).replace(/-/g, ' '))] : []) : [];
    // Note: C-018: installed triggers of both hosts, kept forecast comparisons and the manoeuvre alternative are read-only views; nothing here starts, arms or executes.
    const sci = OPS.science || null;
    const srow = (x) => G.row(x.label, x.value, x.status === 'unknown' ? 'unknown' : x.status === 'short' ? 'short' : null);
    const inst = sci && sci.installed ? safe(() => sci.installed(), []) || [] : [];
    const instRows = inst.length ? inst.map((p) => G.row(p.id + (p.host ? ' · ' + p.host : ''), p.trigger.display, p.trigger.known ? null : 'unknown')) : [G.note('No installed program starts itself.')];
    const cmp = sci && sci.comparisons ? safe(() => sci.comparisons(), []) || [] : [];
    const cmpRows = [].concat(...cmp.map((c) => c.rows.map(srow)));
    const man = sci && sci.maneuvers ? safe(() => sci.maneuvers(), []) || [] : [];
    const manRows = [].concat(...man.map((m) => m.rows.map(srow)));
    main.appendChild(G.stack(
      rcp ? G.panel('Reception', rrows) : null,
      sci ? G.panel('Installed triggers · both hosts', instRows) : null,
      cmpRows.length ? G.panel('Forecast comparison', cmpRows) : null,
      manRows.length ? G.panel('Manoeuvre alternative · not executed', manRows) : null,
      G.panel(TITLE, rows.length ? [G.list(rows, { keep: 'contact-list', label: 'Contact windows' })] : [G.note('No feasible contact within the planning horizon.')]),
      fst ? G.panel('Orbit', [G.row('Period', fmtDur(fst.period), null), G.row('Phase', fmtVal(fst.orbitPhaseDeg) + '°', null), G.row('Light', fst.inEclipse ? 'in eclipse · sun in ' + fmtDur(fst.eclipseLeft) : 'sunlit · eclipse in ' + fmtDur(fst.eclipseIn), null)]) : null));
  };

  // Note: C-020: the conclusions panel is a read-only view of O.evidence.outcomeModel; it dispatches nothing.
  RENDER.outcome = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid;
    main.innerHTML = '';
    const E = OPS.evidence;
    const m = E && E.outcomeModel ? safe(() => E.outcomeModel(), null) : null;
    if (!m) { main.appendChild(G.stack(G.panel('Conclusions', [G.note('Conclusion service not responding.')]))); return; }
    const L = E.outcomeLines(m);
    const rows = []; let head = null;
    for (const l of L) {
      if (l.kind === 'head') { head = l.text; rows.push(G.row(head, '', null)); } else rows.push(G.note(l.text));
    }
    main.appendChild(G.stack(G.panel('Conclusions · read-only', rows)));
  };

  // -- shared documentation index (manual → terminal)
  RENDER.docindex = (main, t, full) => {
    if (!full) return;
    const G = OPS.grid;
    main.innerHTML = '';
    const TITLE = 'Shared documentation index · manuals and their terminals';
    let idx = OPS.content && OPS.content.docIndex ? safe(() => OPS.content.docIndex(), null) : null;
    if (!Array.isArray(idx) || !idx.length) {
      const best = new Map();
      for (const d of OPS.docs.list()) if (!best.has(d.id) || best.get(d.id).rev < d.rev) best.set(d.id, d);
      idx = [...best.values()].map((d) => ({ id: d.id, rev: d.rev, title: d.title, kind: d.kind, terminal: d.terminal }));
    }
    if (!idx.length) { unavailable(main, 'Index empty.'); return; }
    const q = el('input', { type: 'text', placeholder: 'filter by reference or title', 'data-slash': '', 'data-results': '', 'aria-label': 'Filter the index' });
    const lst = G.list([], { keep: 'idx-list', tall: true, label: 'Documentation index' });
    const draw = () => {
      lst.innerHTML = '';
      const f = q.value.trim().toLowerCase();
      for (const d of idx) {
        const tt = d.terminal || (d.terminals && d.terminals[0]);
        const mid = d.manual || d.ref || d.id;
        if (f && !(`${mid} ${d.title} ${d.kind || ''} ${termLabel(tt)}`.toLowerCase().includes(f))) continue;
        lst.appendChild(G.row(mid, `${d.title || ''}${d.kind ? ' · ' + d.kind : ''} · held at ${tt ? termWhere(tt) : d.terminalLabel || d.location || '—'}`, d.rev ? 'rev ' + d.rev : null, { item: 'idx:' + mid }));
      }
    };
    q.addEventListener('input', () => { draw(); roveAll(); });
    draw();
    const bar = G.row('Filter', q, null);
    bar.setAttribute('data-region', '');
    main.appendChild(G.stack(G.panel(TITLE, [bar, lst])));
  };

  // -- read-only lookup (programming terminals): INSPECT an equipment, control, operation or run id, or READ <equipment>.<field>; it changes nothing (spec §12.3)
  const LOOKUP_RE = /^[A-Za-z][\w.-]*$/;
  function lookup(q, t) {
    const s = String(q || '').trim();
    const out = [];
    if (!LOOKUP_RE.test(s)) { out.push('enter an equipment, control, operation or run id, or <equipment>.<field>'); return out; }
    const L = OPS.lang;
    const isCtl = !!(OPS.controls && OPS.controls.get && OPS.controls.get(s));
    const isId = isCtl || !!OPS.equip.get(s) || /^OP-\d+$/i.test(s) || /^[A-Z][A-Z0-9]*-\d+$/.test(s);
    const text = (isId ? 'INSPECT ' : 'READ ') + (/^OP-\d+$/i.test(s) ? s.toUpperCase() : s);
    // Note: only the two read-only forms are ever passed to the interpreter.
    const fn = L && (L.query || L.command);
    if (!fn) out.push('controller unavailable');
    else {
      const r = safe(() => fn.call(L, text, { terminal: t.id, readOnly: true }), { ok: false, lines: ['lookup fault'] }) || { ok: false, lines: [] };
      for (const x of r.lines || []) out.push(String(x));
      if (!isCtl) for (const d of r.diags || []) out.push(fmtDiag(d));
    }
    if (isCtl) out.push(...OPS.consoles.controlLines(OPS.consoles.controlRecord(s)));
    return out;
  }
  // Note: G20.3 dependency panels for a looked-up equipment id: what it relies on and what relies on it, from OPS.deps; empty panels are omitted.
  function depsPanels(q) {
    const D = OPS.deps, G = OPS.grid;
    if (!D || typeof D.of !== 'function') return [];
    const s = String(q || '').trim();
    const id = OPS.equip.get(s) ? s : OPS.equip.get(s.replace(/\.[^.]+$/, '')) ? s.replace(/\.[^.]+$/, '') : null;
    if (!id) return [];
    const name = (x) => { const d = OPS.equip.get(x), p = !d && D.pseudo ? safe(() => D.pseudo(x), null) : null; return (d && d.label ? d.label + ' · ' : p && p.label ? p.label + ' · ' : '') + x; };
    const rows = (edges, end) => edges.map((e) => G.row(e.kind || 'depends', name(e[end]), e.via || null));
    const list = (rs, label) => (rs.length > 5 ? [G.list(rs, { label, tall: true, region: false })] : rs);
    return [G.panel('Relies on · ' + id, list(rows(safe(() => D.of(id), []) || [], 'to'), 'Relies on')), G.panel('Relied on by · ' + id, list(rows(safe(() => D.dependents(id), []) || [], 'from'), 'Relied on by'))].filter(Boolean);
  }
  function lookupBlock(t) {
    const G = OPS.grid;
    const log = ui.termLog.get(t.id) || [];
    ui.termLog.set(t.id, log);
    const out = el('div', { class: 'term', tabindex: '0', 'data-scroll': '', 'data-region': '', 'aria-label': 'Lookup output' }, log.join('\n'));
    const inp = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-fk': 'lookup', 'data-slash': '', 'data-region': '', 'aria-label': 'Equipment, control, operation or run id', placeholder: 'id or id.field · read-only' });
    // Note: per-console lookup history recalled with Up/Down (no completion).
    const hist = ui.hist.get(t.id) || [];
    ui.hist.set(t.id, hist);
    let hi = hist.length, pending = '';
    const deps = el('div', { class: 'og-stack', 'data-deps': '' }, depsPanels(hist[hist.length - 1]));
    const go = () => {
      const line = inp.value.trim();
      if (!line) return;
      inp.value = '';
      if (hist[hist.length - 1] !== line) hist.push(line);
      while (hist.length > 100) hist.shift();
      hi = hist.length; pending = '';
      log.push('? ' + line, ...lookup(line, t));
      while (log.length > 400) log.shift();
      out.textContent = log.join('\n');
      out.scrollTop = out.scrollHeight;
      deps.replaceChildren(...depsPanels(line));
      relink(out); relink(deps);
    };
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); go(); return; }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (hi === hist.length) pending = inp.value;
        hi = Math.max(0, Math.min(hist.length, hi + (e.key === 'ArrowUp' ? -1 : 1)));
        inp.value = hi < hist.length ? hist[hi] : pending;
        const n = inp.value.length;
        inp.setSelectionRange(n, n);
      }
    });
    setTimeout(() => { out.scrollTop = out.scrollHeight; }, 0);
    // Note: top to bottom: input row, output, the read-only hint, then the dependency panels of the last id.
    return G.stack(G.panel('Inspect · equipment, controls, operations and runs · read-only', [G.row('Look up', inp, G.button('Look up', go)), out, G.note('Lookups change nothing. Programs start from their physical controls or automatic triggers; edit and Save them in Programs.')]), deps);
  }
  function fmtDiag(d) {
    if (!d) return '';
    const parts = [d.code + ' · ' + (d.msg || d.title || (OPS.diag.get(d.code) || {}).title || '')];
    if (d.step !== undefined && d.step !== null) parts.push('step ' + String(d.step).padStart(3, '0'));
    if (d.line) parts.push('line ' + d.line);
    if (d.member) parts.push('member ' + d.member);
    if (d.arg) parts.push('argument ' + d.arg);
    if (d.expected && d.got) parts.push('expected ' + d.expected + ', supplied ' + d.got);
    else if (d.expected) parts.push('expected ' + d.expected);
    const refs = d.refs && d.refs.length ? d.refs : [];
    if (d.manual) parts.push(d.manual);
    if (refs.length) parts.push('refs ' + refs.join(' · '));
    return parts.join(' · ');
  }
  RENDER.inspect = (main, t, full) => {
    if (!full) return;
    main.innerHTML = '';
    // Note: a followed equipment id (sel.lookup) is looked up once, as if typed.
    const sel = S(t.id);
    if (sel.lookup) {
      const log = ui.termLog.get(t.id) || [], hist = ui.hist.get(t.id) || [];
      ui.termLog.set(t.id, log); ui.hist.set(t.id, hist);
      if (hist[hist.length - 1] !== sel.lookup) hist.push(sel.lookup);
      log.push('? ' + sel.lookup, ...lookup(sel.lookup, t));
      while (log.length > 400) log.shift();
      sel.lookup = null;
    }
    main.appendChild(lookupBlock(t));
  };

  // -- programs (Ops / Alt Ops): inspection only; each program shows how it is started
  // Note: installed source as a wrapping mono block of the grid kit (no sideways scroll), highlighted with the two styling tools.
  function srcPre(text) { const p = OPS.grid.code(''); p.setAttribute('data-noref', ''); p.innerHTML = highlight(text || '', [], new Set()); return p; }
  RENDER.programs = (main, t, full) => {
    if (!full && busy()) return;
    const P = prog(), G = OPS.grid;
    const keep = main.scrollTop;
    const TITLE = 'Programs · inspection only';
    main.innerHTML = '';
    if (!P) { main.appendChild(G.stack(G.panel(TITLE, G.note('controller unavailable')))); return; }
    const list = safe(() => P.list(t.id), []) || [];
    if (!list.length) { main.appendChild(G.stack(G.panel(TITLE, G.note('No programs listed for this console.')))); return; }
    const sel = S(t.id);
    if (!sel.pview || !list.some((p) => p.id === sel.pview)) sel.pview = list[0].id;
    // Note: same Pick panel as the programming terminals (87a-ops-progui.js), then the record, source and latest run panels top to bottom.
    const U = OPS.progui && OPS.progui.ui;
    const pick = U ? U.railList(progKit(), t, sel, 'pview', (id) => { sel.pview = id; RENDER.programs(main, t, true); }, { title: TITLE }).rail : G.panel(TITLE, G.note('programming view not loaded'));
    const g = safe(() => P.get(sel.pview), null);
    const det = el('div', { class: 'og-stack', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'prog-detail', 'aria-label': 'Program record' });
    if (g) {
      const K = OPS.consoles;
      const st = K.programStarts(g.id);
      const editAt = OPS.term.list('prog').filter((x) => (safe(() => P.list(x.id), []) || []).some((p) => p.id === g.id)).map((x) => x.label);
      det.appendChild(G.panel('Program', [G.row('Program', g.name, g.kind || 'procedure'),
        G.row('Installed', 'r' + (g.active ? g.active.rev : '—') + ' on ' + (g.host || '—') + (g.active && g.active.appliedAt !== undefined && g.active.appliedAt !== null ? ' · since ' + fmtT(g.active.appliedAt) : ''), g.running ? 'Running' : ''),
        ...(st.length ? st.map((x, i) => G.row(i ? '' : 'Started by', K.startText(x))) : [G.row('Started by', 'no binding or trigger installed')]),
        G.row('Edited at', editAt.join(' · ') || '—')], { cls: 'pg-rec' }));
      det.appendChild(G.panel('Installed source', srcPre(g.active ? g.active.text : ''), { cls: 'pg-src' }));
      const R = runs();
      const rs = R ? (safe(() => R.list({ program: g.id, limit: 3 }), []) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0)) : [];
      const cur = rs.length ? safe(() => R.get(rs[0].id), null) || rs[0] : null;
      if (cur && U && U.runPanels) for (const x of U.runPanels(progKit(), t, cur, rs.length, null)) if (x) det.appendChild(x);
    }
    main.appendChild(G.stack(pick, det));
    main.scrollTop = keep;
  };

  // -- control records (information, operations and programming terminals): scope first (G20.4): held here, same place, then a collapsed reference
  const ctlGroups = new Map();
  function controlGroups(t) {
    const K = OPS.consoles, all = K.controls();
    const here = new Set((t.role === 'prog' && prog() ? safe(() => prog().list(t.id), []) || [] : []).map((p) => p.id + ':' + p.activeRev));
    // Note: G22.3: an unplaced or removed panel control leaves no entry, but only once placement has run (headless and early renders keep the registry).
    const PC = OPS.panelControls;
    const placedRun = !!(PC && PC.unplaced && PC.stations && (safe(() => PC.stations(), []) || []).some((x) => x.placed));
    const sig = all.length + '|' + placedRun + '|' + [...here].join(',');
    const hit = ctlGroups.get(t.id);
    if (hit && hit.sig === sig) return hit;
    const held = [], beside = [], near = [], other = [];
    for (const c of all) {
      if (placedRun && PC.unplaced(c.id)) continue;
      const h = K.controlHint(K.controlRecord(c.id), t.id);
      if (!h) continue;
      const d = OPS.controls && OPS.controls.get ? safe(() => OPS.controls.get(c.id), null) : null;
      const loc = d && d.location || {};
      const item = { c, h, text: `${c.id} ${c.label || ''} ${c.subsystem || ''} ${h.legend} ${h.place}`.toLowerCase(), sort: `${h.area || ''}|${h.legend}` };
      // Note: data rule (RC16-stillsjudge-7): a control anchored at this terminal is listed and counted here, held or not.
      if (h.held) held.push(item); else if (h.beside) beside.push(item); else if (loc.room && t.room && (loc.room === t.room || loc.room.startsWith(t.room + ' ·'))) near.push(item); else other.push(item);
    }
    const byLegend = (a, b) => a.sort.localeCompare(b.sort);
    held.sort(byLegend); beside.sort(byLegend); near.sort(byLegend); other.sort(byLegend);
    const v = { sig, held, beside, near, other, total: all.length };
    ctlGroups.set(t.id, v);
    return v;
  }
  RENDER.controls = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid, K = OPS.consoles, sel = S(t.id);
    const keep = main.scrollTop;
    main.innerHTML = '';
    const grp = controlGroups(t);
    if (!grp.total) { main.appendChild(G.stack(G.panel('Controls', G.note('No physical controls registered.')))); return; }
    const redraw = rowFocus(() => RENDER.controls(main, t, true));
    const q = el('input', { type: 'text', placeholder: 'Search control label, legend, panel or ID', 'data-slash': '', 'data-results': '', 'data-region': '', 'aria-label': 'Filter the controls', value: sel.cf || '' });
    const f = (sel.cf || '').trim().toLowerCase();
    const pass = (x) => !f || x.text.includes(f);
    const held = grp.held.filter(pass), beside = grp.beside.filter(pass), near = grp.near.filter(pass), other = grp.other.filter(pass);
    const everything = [...held, ...beside, ...near, ...other];
    if (!sel.ctl || !everything.some((x) => x.c.id === sel.ctl)) sel.ctl = everything.length ? everything[0].c.id : null;
    const mk = (x) => G.row(x.h.legend, x.h.place, x.h.starts, { item: 'ctl:' + x.c.id, on: x.c.id === sel.ctl, opens: true, onclick: () => { sel.ctl = x.c.id; redraw(); } });
    const panels = [];
    panels.push(G.panel('Controls', [
      G.note('Physical controls are operated in the ship, at the place shown. Select one to see what it starts.'),
      G.note(`${grp.held.length} control${grp.held.length === 1 ? '' : 's'} start programs held at this terminal${grp.beside.length ? `; ${grp.beside.length} more stand${grp.beside.length === 1 ? 's' : ''} beside this terminal` : ''}. ${grp.total - grp.held.length - grp.beside.length} others.`),
      G.row('Search', q, null, { wide: true }),
    ], { sec: 'controls-scope', accent: false }));
    if (held.length) panels.push(G.panel('Held at this terminal', [G.list(held.map(mk), { keep: 'ctl-held', label: 'Controls held here' })], { accent: true }));
    if (beside.length) panels.push(G.panel('Beside this terminal', [G.list(beside.map(mk), { keep: 'ctl-beside', label: 'Controls beside this terminal' })], { accent: true }));
    // Note: the selected control's record sits right under the list it came from, top to bottom: what it is, where, what it starts, what it did last.
    const rec = sel.ctl ? K.controlRecord(sel.ctl) : null;
    const h = rec ? K.controlHint(rec, t.id) : null;
    const det = el('div', { 'data-detail': '', tabindex: '0', 'data-scroll': '', 'data-region': '', 'data-k': 'ctl-detail', 'aria-label': 'Control record' });
    if (rec && h) {
      const tl = (x) => (OPS.term.get(x) || {}).label || x;
      const stt = OPS.panelControls && OPS.panelControls.status ? safe(() => OPS.panelControls.status(rec.id), null) : null;
      const R = (lead, body, o) => G.row(lead, body, null, Object.assign({ wide: true }, o));
      const rows = [R('Control', `${h.human} · ${rec.id}`)];
      if (stt) rows.push(R('Status', stt.text, { fk: 'ctl-status' }));
      rows.push(R('Where', h.place + (h.area ? ' · ' + h.area : '')));
      if (!rec.bindings.length) rows.push(R('Starts', 'Nothing: no binding installed, operating it starts nothing.'));
      for (const b of rec.bindings) rows.push(R('Starts', `${b.id}${b.program && b.program !== b.id ? ' (' + b.program + ')' : ''}${b.rev !== null && b.rev !== undefined ? ' r' + b.rev : ''} · ${b.event || '?'} → ${b.entry || b.program || '?'}${b.repeat ? ' · repeat ' + b.repeat : ''}`));
      rows.push(R('Programmed at', rec.progTerms.map(tl).join(' · ') || '—'));
      rows.push(R('Last operated', h.last ? `${h.last.id} ${h.last.event} · ${fmtT(h.last.t)} · ${h.last.status}${h.last.reason ? ' · ' + h.last.reason : ''}${evProv(OPS.events && OPS.events.get ? safe(() => OPS.events.get(h.last.id), null) : null) ? ' · ' + evProv(OPS.events.get(h.last.id)) : ''}` : 'Not operated yet'));
      if (h.lastRun) rows.push(R('Last run', `${h.lastRun}${h.lastRunStatus ? ' · ' + h.lastRunStatus : ''}`));
      rows.push(R('Documentation', [...rec.manuals, ...rec.docTerms.map((x) => 'at ' + tl(x))].join(' · ') || '—'));
      // Note: bindings and procedures open in this terminal's Programs view when it can edit them; the last run opens its trace.
      const here = new Set((safe(() => prog().list(t.id), []) || []).map((p) => p.id));
      const btns = [];
      // Note: E-047: bindings are read-only references here (edited on the Ops tablet at the control); procedures open read-write in Programs where this terminal lists them.
      const T = OPS.tablet;
      for (const b of rec.bindings) if (b.program && T && T.isBinding && safe(() => T.isBinding(b.program), false)) rows.push(bindingRow(b.program, b.rev));
      for (const b of rec.bindings) if (b.entry && here.has(b.entry)) btns.push(G.button('Inspect procedure', () => drill('editor', { prog: b.entry, node: 'procedure', nodeSet: b.entry, bind: b.program, pgctl: rec.id, diags: null, save: null })));
      if (h.lastRun && hasView(t, 'runs')) btns.push(G.button('Open last trace', () => drill('runs', { run: h.lastRun }, { detail: true }), { act: 'ctl-trace' }));
      if (stt && stt.state !== 'ready' && hasView(t, 'work')) btns.push(G.button('Open Work', () => { if (OPS.panelControls.acknowledgeView) safe(() => OPS.panelControls.acknowledgeView(rec.id)); drill('work'); }));
      if (btns.length) rows.push(G.buttons(...btns));
      det.appendChild(G.panel(h.legend, rows, { keep: true, sec: 'ctl-record' }));
    } else det.appendChild(G.panel('Control', G.note('Select a control.'), { keep: true }));
    panels.push(det);
    if (near.length) panels.push(G.panel('Same place', [G.list(near.map(mk), { keep: 'ctl-near', label: 'Controls at this place' })]));
    // Note: the rest of the registry stays a collapsed reference (G20.4).
    if (other.length) {
      const open = !!sel.cfold || !!f;
      const head = G.row(null, `${open ? '▾' : '▸'} All other controls (${other.length})`, null, { item: 'ctl-fold', opens: true, wide: true, onclick: () => { sel.cfold = !sel.cfold; redraw(); } });
      panels.push(G.panel('Reference', [head, open ? G.list(other.map(mk), { keep: 'ctl-other', tall: true, label: 'Other controls' }) : null]));
    }
    main.appendChild(G.stack(...panels));
    q.addEventListener('input', () => { sel.cf = q.value; redraw(); const nq = main.querySelector('input[type=text]'); if (nq) { nq.focus(); const n = nq.value.length; if (nq.setSelectionRange) nq.setSelectionRange(n, n); } });
    main.scrollTop = keep;
  };

  // -- programming terminal: saved procedures + editor
  // Note: fallback quantity scan (number + unit) used until 82-ops-lang.js provides lang.quantities.
  function quantities(text) {
    const L = lang();
    if (L && L.quantities) return safe(() => L.quantities(text), []) || [];
    const out = [];
    const lines = text.split('\n');
    let idx = 0;
    lines.forEach((ln, i) => {
      const re = /(-?\d+(?:\.\d+)?)\s*([A-Za-z%][A-Za-z0-9%/]*)/g;
      let m;
      while ((m = re.exec(ln))) {
        const dim = OPS.unitDim(m[2]);
        if (!dim) continue;
        const name = (/^\s*([a-z_][a-z0-9_]*)\s*:/.exec(ln) || [])[1] || null;
        out.push({ index: idx++, line: i + 1, col: m.index + 1, len: m[0].length, dim, value: parseFloat(m[1]), unit: m[2], name });
      }
    });
    return out;
  }
  function setQuantity(text, index, value, unit) {
    const L = lang();
    if (L && L.setQuantity) return safe(() => L.setQuantity(text, index, value, unit), text);
    const q = quantities(text).find((x) => x.index === index);
    if (!q) return text;
    const lines = text.split('\n');
    const ln = lines[q.line - 1];
    lines[q.line - 1] = ln.slice(0, q.col - 1) + OPS.fmtNum(value) + ' ' + unit + ln.slice(q.col - 1 + q.len);
    return lines.join('\n');
  }
  function renumberText(text) {
    const L = OPS.lang;
    if (L && L.renumber) {
      const r = safe(() => L.renumber(text), null);
      if (typeof r === 'string') return r;
      if (r && typeof r.text === 'string') return r.text;
    }
    return text;
  }
  const KW = /\b(PROCEDURE|SETTINGS|STEPS|END|ENDIF|ENDEACH|READ|INTO|SET|VALUE|WAIT|TIMEOUT|RESULT|IF|ELSE|EACH|IN|RULE|RUN|INSPECT|WHEN|EVERY|FOR|AND|OR|NOT|AFTER|REARM|STATE|BINDING|CONTROLLER|ON|RATE|EDGE|LEVEL|REPEAT|TRIGGER|AT|LOG)\b/g;
  function highlight(text, qs, badLines) {
    const lines = text.split('\n');
    const byLine = new Map();
    for (const q of qs) { if (!byLine.has(q.line)) byLine.set(q.line, []); byLine.get(q.line).push(q); }
    return lines.map((ln, i) => {
      const qq = (byLine.get(i + 1) || []).slice().sort((a, b) => a.col - b.col);
      let out = '', pos = 0;
      const plain = (s) => {
        const c = s.search(/(#|--)/);
        const code = c >= 0 ? s.slice(0, c) : s, com = c >= 0 ? s.slice(c) : '';
        return esc(code).replace(KW, '<span class="kw">$1</span>').replace(/^(\s*)(\d{3})\b/, '$1<span class="num">$2</span>') + (com ? '<span class="cm">' + esc(com) + '</span>' : '');
      };
      for (const q of qq) {
        const a = q.col - 1;
        if (a < pos) continue;
        out += plain(ln.slice(pos, a)) + '<span class="qf">' + esc(ln.slice(a, a + q.len)) + '</span>';
        pos = a + q.len;
      }
      out += plain(ln.slice(pos));
      return out;
    }).join('\n') + '\n';
  }
  // Note: plain code editor: line gutter, highlight layer under a transparent textarea, annotated quantity fields laid over their tokens, live editor-supplied step numbers.
  function codeView(text, { readonly, onChange, badLines, fk }) {
    // Note: the editable draft pane is a CMD-mode stop of its own (Enter or E edits); the read-only pane scrolls with the arrows.
    const wrap = el('div', { class: 'code' + (readonly ? ' ro' : ''), 'data-noref': '', tabindex: readonly ? null : '0', 'data-pane': readonly ? null : '', 'data-region': readonly ? null : '', 'data-fk': readonly ? null : (fk || 'code') + '-pane', 'aria-label': readonly ? null : 'Draft · Enter or E to edit' });
    const gut = el('div', { class: 'gut' });
    const cw = el('div', { class: 'cw' });
    const pre = el('pre', { 'aria-hidden': 'true' });
    const ta = el('textarea', { spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', wrap: 'off', tabindex: readonly ? null : '-1', 'data-fk': fk || null, 'data-region': readonly ? '' : null, 'data-scroll': readonly ? '' : null, 'aria-label': readonly ? 'Active revision (read only)' : 'Draft source' });
    const layer = el('div', { class: 'qlayer', 'data-region': readonly ? null : '', 'aria-label': 'Quantity fields' });
    if (readonly) ta.readOnly = true;
    ta.value = text;
    cw.appendChild(pre); cw.appendChild(ta); cw.appendChild(layer);
    wrap.appendChild(gut); wrap.appendChild(cw);
    const LH = 17, PT = 6, PL = 8;
    let qs = [], chW = 0, rnTimer = 0;
    const measure = () => {
      if (chW || !wrap.isConnected) return;
      const sp = el('span', { class: 'og-measure' }, 'M'.repeat(40));
      sp.style.font = getComputedStyle(ta).font;
      cw.appendChild(sp);
      chW = sp.getBoundingClientRect().width / 40;
      sp.remove();
    };
    const drawGutter = () => {
      const n = ta.value.split('\n').length;
      const bad = badLines || new Set();
      let h = '';
      for (let i = 1; i <= n; i++) h += (bad.has(i) ? '<span class="x">' + i + '</span>' : String(i)) + '\n';
      gut.innerHTML = h;
      gut.scrollTop = ta.scrollTop;
    };
    const place = () => {
      for (const f of layer.children) {
        const q = f._q;
        f.style.top = PT + (q.line - 1) * LH - ta.scrollTop + 'px';
        f.style.left = PL + (q.col - 1) * chW - ta.scrollLeft + 'px';
      }
    };
    // Note: a focused quantity field scrolls its token into view (the layer itself never scrolls).
    const reveal = (q) => {
      if (!chW) return;
      const top = (q.line - 1) * LH, h = ta.clientHeight, w = ta.clientWidth;
      if (top < ta.scrollTop) ta.scrollTop = Math.max(0, top - LH);
      else if (top + 2 * LH + 2 * PT > ta.scrollTop + h) ta.scrollTop = top + 2 * LH + 2 * PT - h;
      const left = (q.col - 1) * chW, fw = 18 * chW;
      if (left < ta.scrollLeft) ta.scrollLeft = Math.max(0, left - 4 * chW);
      else if (left + fw + PL > ta.scrollLeft + w) ta.scrollLeft = left + fw + PL - w;
      layer.scrollTop = layer.scrollLeft = cw.scrollTop = cw.scrollLeft = 0;
      pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gut.scrollTop = ta.scrollTop;
      place();
    };
    const drawFields = () => {
      // Note: rebuilding the fields keeps keyboard focus and caret on the same quantity.
      const af = document.activeElement;
      const keepFk = af && layer.contains(af) ? af.dataset.fk : null;
      const keepSel = keepFk && af.tagName === 'INPUT' ? [af.selectionStart, af.selectionEnd] : null;
      layer.innerHTML = '';
      measure();
      if (!chW) return;
      for (const q of qs) {
        const D = OPS.DIMS[q.dim];
        const f = el('div', { class: 'qin' + (readonly ? ' ro' : ''), title: (q.name ? q.name + ' · ' : '') + q.dim });
        f._q = q;
        if (readonly) { f.appendChild(el('span', { class: 'n' }, OPS.fmtNum(q.value))); f.appendChild(el('span', { class: 'u' }, q.unit)); }
        else {
          const num = el('input', { type: 'text', inputmode: 'decimal', value: OPS.fmtNum(q.value), size: '4', 'data-fk': 'q' + q.index + 'n', 'aria-label': (q.name ? q.name + ' ' : '') + 'value, line ' + q.line });
          num.style.width = Math.max(3, String(OPS.fmtNum(q.value)).length + 1) + 'ch';
          const unit = el('select', { 'data-fk': 'q' + q.index + 'u', 'aria-label': (q.name ? q.name + ' ' : '') + 'unit, line ' + q.line });
          for (const u of Object.keys(D ? D.units : { [q.unit]: 1 })) unit.appendChild(el('option', { value: u, selected: u === q.unit }, u));
          const apply = () => {
            const v = parseFloat(num.value);
            if (!Number.isFinite(v)) { num.value = OPS.fmtNum(q.value); return; }
            const st = ta.scrollTop;
            ta.value = setQuantity(ta.value, q.index, v, unit.value);
            ta.scrollTop = st;
            refresh();
            if (onChange) onChange(ta.value);
          };
          num.addEventListener('change', apply);
          num.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); apply(); return; }
            if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); if (stepNumber(num, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey)) apply(); }
          });
          num.addEventListener('input', () => { num.style.width = Math.max(3, num.value.length + 1) + 'ch'; });
          unit.addEventListener('change', apply);
          // Note: Up/Down choose the unit directly (no popup), the same on every platform.
          unit.addEventListener('keydown', (e) => {
            if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.altKey || e.metaKey) return;
            e.preventDefault();
            const i = Math.max(0, Math.min(unit.options.length - 1, unit.selectedIndex + (e.key === 'ArrowDown' ? 1 : -1)));
            if (i !== unit.selectedIndex) { unit.selectedIndex = i; apply(); }
          });
          f.addEventListener('focusin', () => { reveal(q); setTimeout(() => reveal(q), 0); });
          f.appendChild(num); f.appendChild(unit);
        }
        layer.appendChild(f);
      }
      place();
      if (keepFk) {
        const e = layer.querySelector('[data-fk="' + keepFk + '"]');
        if (e) { safe(() => e.focus({ preventScroll: true })); if (keepSel && e.setSelectionRange) safe(() => e.setSelectionRange(e.value.length, e.value.length)); }
      }
    };
    const refresh = () => {
      qs = quantities(ta.value);
      pre.innerHTML = highlight(ta.value, qs, badLines);
      pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft;
      drawGutter();
      drawFields();
    };
    // Note: step numbers are the editor's: after a pause in typing the source is renumbered, keeping the caret at the same distance from its line end.
    const renumber = () => {
      const a = ta.selectionStart, v = ta.value;
      const nv = renumberText(v);
      if (nv === v) return;
      const before = v.slice(0, a).split('\n');
      const li = before.length - 1, fromEnd = v.split('\n')[li].length - before[li].length;
      const nl = nv.split('\n');
      let pos = 0;
      for (let i = 0; i < li; i++) pos += nl[i].length + 1;
      pos += Math.max(0, (nl[li] || '').length - fromEnd);
      const st = ta.scrollTop;
      ta.value = nv;
      ta.setSelectionRange(pos, pos);
      ta.scrollTop = st;
      refresh();
      if (onChange) onChange(ta.value);
    };
    ta.addEventListener('input', () => {
      refresh();
      if (onChange) onChange(ta.value);
      clearTimeout(rnTimer);
      rnTimer = setTimeout(() => { if (document.activeElement === ta) renumber(); }, 900);
    });
    // Note: renumber after the focus move settles, so a quantity field receiving focus is rebuilt with it.
    ta.addEventListener('blur', () => { clearTimeout(rnTimer); if (!readonly) setTimeout(() => { if (ta.isConnected) renumber(); }, 0); });
    ta.addEventListener('scroll', () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gut.scrollTop = ta.scrollTop; place(); });
    refresh();
    setTimeout(() => { if (!chW) drawFields(); }, 0);
    wrap.ta = ta;
    wrap.refresh = refresh;
    wrap.renumber = renumber;
    wrap.gotoLine = (n) => {
      const lines = ta.value.split('\n');
      let a = 0;
      for (let i = 0; i < n - 1 && i < lines.length; i++) a += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(a, a + (lines[n - 1] || '').length);
      ta.scrollTop = Math.max(0, (n - 4) * LH);
    };
    return wrap;
  }
  function stashEditor() {
    const ed = ui.editor;
    // Note: only real edits become unsaved buffers; an untouched draft equals its saved baseline.
    if (ed && ed.progId && ed.view && ed.view.ta) { if (ed.view.ta.value !== ed.base) ui.buffers.set(ed.progId, ed.view.ta.value); else ui.buffers.delete(ed.progId); }
  }
  // Note: the Programs view (searchable list, control/binding/procedure chain, exact Save feedback) lives in 87a-ops-progui.js; this hands it the console internals.
  const progKit = () => ({ prog, lang, runs, S, ui, stashEditor, codeView, traceBlock, busy, unavailable, fmtDiag, switchView: drillView, roveAll, focusEl });
  // Note: the console's pure helpers for hosts that mount the G2 editor elsewhere (the Ops tablet, 87e).
  OPS.ui.editorKit = () => ({ codeView, traceBlock, fmtDiag, unavailable });
  RENDER.editor = (main, t, full) => {
    const U = OPS.progui && OPS.progui.ui;
    if (!U) { if (full) unavailable(main, 'programming view not loaded'); return; }
    return U.editor(main, t, full, progKit());
  };

  // -- programming terminal: readings as a dependency hierarchy (TM-1, G20.3): dependents above what they rely on, collapsed by default, no empty headings
  // Note: scope = the devices this terminal lists; extras = what they rely on (muted rows, "not read here"); levels come from OPS.deps.layout (longest path, cycles condensed).
  function readingsModel(t) {
    const D = OPS.deps;
    const devs = OPS.equip.list((e) => !e.control && (t.caps.includes(e.subsystem) || (t.subsystem && e.subsystem === t.subsystem)));
    const scope = new Set(devs.map((d) => d.id));
    const cl = D && D.closure ? D.closure([...scope], 2) : { nodes: [...scope], edges: [], extra: [] };
    const order = t.caps.concat(t.subsystem ? [t.subsystem] : []);
    const rows = D && D.layout ? D.layout(cl.nodes, cl.edges, order) : cl.nodes.map((id) => ({ id, level: 0 }));
    const hasEdge = new Set();
    for (const e of cl.edges) { hasEdge.add(e.from); hasEdge.add(e.to); }
    return { devs, scope, rows, edges: cl.edges, hasEdge };
  }
  // Note: a device is readable when its interfaces declare obs or setting members.
  const readable = (d) => membersOf(d, ['obs', 'setting']).length > 0;
  function readingRows(t, d, indent) {
    const G = OPS.grid;
    const out = [];
    for (const m of membersOf(d, ['obs', 'setting'])) {
      const { s } = readField(t.id, d, m.name);
      const q = s ? s.quality || 'good' : 'none';
      const state = s ? q : 'no sample';
      const body = [(s ? fmtVal(s.v) : '—') + (m.kind === 'setting' ? ' (setting)' : '') + (s ? ' · ' + (s.src || '—') : '') + ' · ', q === 'good' ? state : G.strong('attention', state)];
      out.push(G.row(m.name, body, s ? fmtAge(OPS.clock.t - s.t) : '—', { indent: indent || 1 }));
    }
    return out;
  }
  function inlineReadings(t, d) {
    const parts = [];
    for (const m of membersOf(d, ['obs', 'setting']).filter((x) => x.kind === 'obs').slice(0, 3)) {
      const { s } = readField(t.id, d, m.name);
      parts.push(m.name + ' ' + (s ? fmtVal(s.v) : '—'));
    }
    return parts.join(' · ');
  }
  RENDER.readings = (main, t, full) => {
    if (!full && busy()) return;
    const G = OPS.grid, sel = S(t.id);
    const keep = main.scrollTop;
    main.innerHTML = '';
    const M = readingsModel(t);
    const open = (sel.rdOpen = sel.rdOpen || {});
    const redraw = rowFocus(() => RENDER.readings(main, t, true));
    const toggle = (k) => () => { open[k] = !open[k]; redraw(); };
    const byId = new Map(M.devs.map((d) => [d.id, d]));
    // Note: devices without readable members and without any dependency are folded into a count, never shown as empty headings.
    let hidden = 0;
    const shown = M.rows.filter((r) => { const d = byId.get(r.id); if (d && !readable(d) && !M.hasEdge.has(r.id)) { hidden++; return false; } return true; });
    // Note: rows of one level and one type fold into a group row (collapsed by default); a dependency never crosses a group because a level is part of the key.
    const groups = new Map();
    for (const r of shown) {
      const d = byId.get(r.id), e = OPS.equip.get(r.id);
      const sig = d ? (d.subsystem || '') + ':' + ((d.interfaces || []).map((i) => i.code).join('+') || '-') : e ? 'extra:' + (e.subsystem || '') : 'extra:' + ((OPS.deps.pseudo && OPS.deps.pseudo(r.id) || {}).kind || 'node');
      const k = r.level + '|' + sig + (r.scc ? '|' + r.scc : '');
      if (!groups.has(k)) groups.set(k, { k, level: r.level, sig, rows: [], scope: !!d });
      groups.get(k).rows.push(r);
    }
    const out = [];
    // Note: a followed equipment id (rdFocus, L3) opens its group and level band once and marks its row.
    const focus = sel.rdFocus || null, force = !!focus && sel.rdFocusDone !== focus;
    if (force) sel.rdFocusDone = focus;
    const mark = (row, id) => { if (focus && id === focus) { row.classList.add('on'); row.setAttribute('data-autofocus', ''); } return row; };
    const deviceRow = (r, indent) => {
      const d = byId.get(r.id), e = OPS.equip.get(r.id), key = 'dev:' + r.id, isOpen = !!open[key];
      const label = (e && e.label && e.label !== r.id ? e.label + ' · ' : '') + r.id;
      if (!d) {
        const ps = OPS.deps.pseudo ? OPS.deps.pseudo(r.id) : null;
        const pr = G.row(ps ? ps.kind || 'relies on' : 'relies on', label + (r.scc ? ' · mutual' : ''), 'L' + r.level, { indent, muted: true, tip: 'Not read at this terminal' });
        pr.setAttribute('data-dep', r.id);
        return [mark(pr, r.id)];
      }
      const canOpen = readable(d);
      const inline = canOpen && !isOpen ? inlineReadings(t, d) : '';
      const row = G.row(canOpen ? (isOpen ? '▾' : '▸') : '', label + (r.scc ? ' · mutual' : '') + (inline ? ' · ' + inline : ''), 'L' + r.level, { indent, item: key, opens: canOpen, onclick: canOpen ? toggle(key) : null });
      row.setAttribute('data-sec', r.id); row.setAttribute('data-dep', r.id);
      mark(row, r.id);
      return [row, ...(isOpen ? readingRows(t, d, indent ? indent + 1 : 1) : [])];
    };
    for (const g of [...groups.values()].sort((a, b) => a.level - b.level)) {
      const first = M.rows.indexOf(g.rows[0]);
      g.first = first;
    }
    // Note: groups keep the order of their first member in the layout (level, subsystem order, natural id).
    const items = [];
    for (const g of [...groups.values()]) g.first = M.rows.indexOf(g.rows[0]);
    for (const g of [...groups.values()].sort((a, b) => a.first - b.first)) {
      const hasFocus = !!focus && g.rows.some((r) => r.id === focus);
      if (g.rows.length <= 1) { items.push({ level: g.level, focus: hasFocus, nodes: g.rows.flatMap((r) => deviceRow(r, 0)) }); continue; }
      if (hasFocus && force) open['grp:' + g.k] = true;
      const gk = 'grp:' + g.k, isOpen = !!open[gk] || !!sel.rdAll;
      const names = g.rows.slice(0, 2).map((r) => (OPS.equip.get(r.id) || {}).label || r.id).join(', ');
      items.push({ level: g.level, focus: hasFocus, nodes: [G.row(isOpen ? '▾' : '▸', `${g.rows.length} ${g.scope ? 'devices' : 'not read here'} · ${g.sig.replace(/^extra:/, '').replace(/:-$/, '').replace(/:/, ' · ')} · ${names}…`, 'L' + g.level, { item: gk, opens: true, onclick: toggle(gk) }), ...(isOpen ? g.rows.flatMap((r) => deviceRow(r, 1)) : [])] });
    }
    // Note: a long hierarchy folds into contiguous level bands (order is untouched); the top band starts open so the first screen shows the dependents.
    const BAND = 8;
    if (items.length <= BAND * 3 || sel.rdAll) for (const it of items) out.push(...it.nodes);
    else {
      const bands = [];
      for (const it of items) {
        const cur = bands[bands.length - 1];
        if (cur && (cur.items.length < BAND || cur.last === it.level)) { cur.items.push(it); cur.last = it.level; } else bands.push({ first: it.level, last: it.level, items: [it] });
      }
      bands.forEach((bd, i) => {
        if (force && bd.items.some((it) => it.focus)) open['band:' + bd.first] = true;
        const bk = 'band:' + bd.first, isOpen = open[bk] === undefined ? i === 0 : !!open[bk];
        out.push(G.row(isOpen ? '▾' : '▸', `Levels L${bd.first}${bd.last !== bd.first ? '–L' + bd.last : ''} · ${bd.items.length} rows`, 'L' + bd.first, { item: bk, opens: true, onclick: () => { open[bk] = !isOpen; redraw(); } }));
        if (isOpen) for (const it of bd.items) out.push(...it.nodes);
      });
    }
    if (hidden) out.push(G.note(`${hidden} device${hidden === 1 ? '' : 's'} without readings here.`));
    const lst = G.list(out, { keep: 'readings-list', tall: true, label: 'Readings by dependency level' });
    const panels = [];
    if (!M.devs.length) panels.push(G.panel('Readings', G.note('No equipment registered for this console\'s subsystems.')));
    else panels.push(G.panel('Readings', [G.note('Top rows rely on the rows below them. Enter opens a row.'), lst], { sec: 'readings' }));
    // Note: the command history is omitted when empty and folded by default when present.
    const opsL = OPS.op.list((o) => M.scope.has(o.device)).slice(-40).reverse();
    if (opsL.length) {
      const hOpen = !!sel.rdHist;
      const head = G.row(hOpen ? '▾' : '▸', `Command history (${opsL.length})`, null, { item: 'rd-hist', opens: true, wide: true, onclick: () => { sel.rdHist = !sel.rdHist; redraw(); } });
      const rows = hOpen ? opsL.map((o) => {
        const og = o.origin || {};
        return G.row(fmtT(o.updated), `${o.id} ${o.kind} · ${o.device}.${o.member}${[og.program ? og.program + ' r' + og.rev : null, og.run, og.terminal ? termLabel(og.terminal) : null].filter(Boolean).length ? ' · ' + [og.program ? og.program + ' r' + og.rev : null, og.run, og.terminal ? termLabel(og.terminal) : null].filter(Boolean).join(' · ') : ''}`, [...statusNodes(o.status, OPS.op.failed(o)), (o.error ? ' · ' + o.error.code : '') + (Number.isFinite(o.progress) ? ' · ' + Math.round(o.progress * 100) + NB + '%' : '')]);
      }) : [];
      panels.push(G.panel('Command history', [head, ...rows]));
    }
    main.appendChild(G.stack(...panels));
    main.scrollTop = keep;
  };

  // -- equipment panel: the device's own instruments and the controls its hardware has, issued with the panel as local origin
  RENDER.panel = (main, t, full) => {
    if (!full && busy()) return;
    const P = t.panel, sel = S(t.id), G = OPS.grid;
    const keep = main.scrollTop;
    main.innerHTML = '';
    const dev = OPS.equip.get(P.device);
    const TITLE = 'Local panel · hardwired to ' + P.device;
    if (!dev) { main.appendChild(G.stack(G.panel(TITLE, [G.note('Device not registered.')]))); return; }
    const ifs = (dev.interfaces || []).map((i) => i.code + ' v' + i.version).join(', ');
    const readings = [];
    for (const f of P.fields) {
      if (!OPS.memberOf(dev.id, f) && !(dev.impl && dev.impl.read && safe(() => dev.impl.read(f, { terminal: t.id, local: true }), null))) continue;
      const { s } = readField(t.id, dev, f);
      readings.push(G.row(f, s ? `${fmtVal(s.v)} · ${s.src || '—'} · sampled ${fmtT(s.t)}` : '—', s ? fmtAge(OPS.age(s)) + ' · ' + s.quality : 'none', { strong: s && s.quality === 'good' ? null : 'attention', cell: 'trail' }));
    }
    const K = OPS.consoles;
    const ctl = [];
    const said = (r) => (r.fired ? `${r.control} ${r.event} · ${r.ev ? r.ev.id + ' · ' : ''}${r.ok ? 'delivered to ' + ((r.ev && r.ev.delivered) || []).map((d) => d.program || d.sub).join(', ') : r.why || 'not delivered'}` : r.op ? `${r.control} · ${r.op.id} · ${r.op.status}` : `${r.control || ''} · ${r.why || 'no response'}`);
    let auto = true;
    for (const [label, kind, member, hint, key, phys] of P.controls) {
      if (!phys && !OPS.memberOf(dev.id, member)) continue;
      const cid = K.panelControlId(t.id, member);
      const rec = K.controlRecord(cid);
      const bnd = rec && rec.bindings.length ? rec.bindings.map((b) => `${b.event} · ${b.entry || b.program}${b.rev ? ' r' + b.rev : ''}`).join(' · ') : 'no binding installed';
      const info = `${hint} · ${cid} · ${bnd}`;
      if (kind === 'call') {
        ctl.push(G.row(el('button', { class: 'b', 'data-ctl': member, 'data-sk': key || null, 'data-sl': label.split(' ')[0].toUpperCase(), 'data-arm': key ? '' : null, 'data-autofocus': auto ? '' : null, onclick: () => { sel.msg = said(K.panelPress(t.id, member)); RENDER.panel(main, t, true); } }, label), info, null, { muted: 'body' }));
        auto = false;
      } else {
        // Note: a rotary selector with labelled detents; turning to another detent fires SELECTED(value); the current detent is the pressed (bold, accent-outlined) button.
        const pos = rec ? rec.position : null;
        const det = (rec && OPS.controls.get(cid) && OPS.controls.get(cid).values) || [];
        ctl.push(G.row(label, G.buttons(...det.map((v) => el('button', { class: 'b' + (v === pos ? ' pri' : ''), 'data-ctl': member + ':' + v, 'aria-pressed': v === pos ? 'true' : 'false', onclick: () => { sel.msg = said(K.panelPress(t.id, member, v)); RENDER.panel(main, t, true); } }, v))), pos === null || pos === undefined ? null : 'at ' + pos));
        ctl.push(G.row('', info, null, { muted: 'body' }));
      }
    }
    if (!ctl.length) ctl.push(G.note('No local controls fitted on this panel. Commands reach this unit only through its controller programs.'));
    if (sel.msg) ctl.push(G.row('Result', sel.msg, null));
    const opsL = OPS.op.list((o) => o.device === dev.id).slice(-12).reverse();
    const opRows = opsL.map((o) => { const og = o.origin || {}; return G.row(fmtT(o.updated), `${o.id} · ${o.member} · ${og.local ? 'local panel' : [og.program ? og.program + ' r' + og.rev : null, og.run, og.terminal ? termLabel(og.terminal) : null].filter(Boolean).join(' · ') || '—'}`, [...statusNodes(o.status, OPS.op.failed(o)), o.error ? ' · ' + o.error.code : '']); });
    main.appendChild(G.stack(
      G.panel(TITLE, [G.row('Unit', dev.label || dev.id, null), G.row('Id', dev.id + (ifs ? ' · ' + ifs : ''), null), G.note('Local instruments over the panel\'s own wiring; no network path is used. ' + (P.supply === 'mech' ? 'Mechanical position indicator and handle; works without supply.' : 'Panel is fed from the device supply.'))]),
      G.panel('Readings', readings),
      G.panel('Controls fitted · each contact fires its event; installed bindings decide what happens', ctl, { region: true }),
      G.panel('Operations on this unit · all origins', opRows)));
    main.scrollTop = keep;
  };

  // -- documentation terminal
  // Note: the DOC renderers live in 87d-ops-docview.js; this file hands over its DOM helpers and keeps search, navigation and views.
  let docViewApi = null;
  function dv() {
    if (!docViewApi) docViewApi = OPS.docview.make({ el, refNodes, fmtVal, fmtT, recText, safe, followRef });
    return docViewApi;
  }
  const renderManual = (d, focusSec) => dv().renderManual(d, focusSec);
  const renderIface = (c) => dv().renderIface(c);
  const renderMember = (c, m) => dv().renderMember(c, m);
  const renderEquip = (e) => dv().renderEquip(e);
  const renderDiagDef = (value, tag) => dv().renderDiagDef(value, tag);
  function heldHere(tid) {
    const best = new Map();
    for (const d of OPS.docs.atTerminal(tid)) if ((!best.has(d.id) || best.get(d.id).rev < d.rev)) best.set(d.id, d);
    return [...best.values()];
  }
  // Note: the search itself is pure data in 86a-ops-docs.js (content.docs.search); this file renders its rows.
  const docSearch = (tid, q) => OPS.content.docs.search(tid, q);
  const KIND_LABEL = { manual: 'Manual', interface: 'Interface', member: 'Member', equipment: 'Equipment', error: 'Error', record: 'Record', remote: 'Other terminal', unavailable: 'Not found' };
  function remoteCard(r) {
    const d = r.rr && (OPS.docs.get(r.rr.manual, r.rr.rev) || OPS.docs.get(r.rr.manual));
    const rows = [['Reference', r.rr ? r.rr.matchedRef : r.id], ['Resolves to', r.id], ['Held at', r.title || '—'], ['Store', d ? (OPS.docs.readable(d) ? 'responding' : 'not responding') : '—'], ['At this terminal', 'No local copy']];
    const pn = dv().page();
    pn.appendChild(el('h1', null, r.id));
    pn.appendChild(dv().note('Held at another documentation terminal'));
    for (const [k, v] of rows) pn.appendChild(dv().row(k, v, ''));
    return pn;
  }
  function unavailableCard(r) {
    const pn = dv().page();
    pn.appendChild(el('h1', null, 'Reference unavailable'));
    pn.appendChild(dv().row('Requested', r.id, ''));
    pn.appendChild(dv().note('No manual or section with this reference is registered.'));
    return pn;
  }
  // Note: re-render inside a view after a row toggle; focus is kept only when the console is open (detached renders have no root).
  function keepFocus(fn) { const st = ui.root && ui.open ? snapFocus() : null; fn(); if (st) restoreFocus(st); }
  // Note: G20 DOC views: one stack, top to bottom: the input row and result rows in a panel, the opened document below.
  RENDER.search = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id), G = OPS.grid;
    main.innerHTML = '';
    const q = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': 'Search', placeholder: 'Equipment, manual, error, interface' });
    q.value = sel.q || '';
    const lst = G.list([], { keep: 'doc-results', label: 'Results' });
    const body = el('div', { class: 'og-stack', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'doc-detail', 'aria-label': 'Document' });
    const open = (r) => {
      sel.open = r.key;
      body.innerHTML = '';
      if (r.kind === 'manual') { body.appendChild(renderManual(r.d, r.sec)); const f = body.querySelector('#ops-focus-sec'); if (f) setTimeout(() => safe(() => f.scrollIntoView({ block: 'start' })), 0); }
      else if (r.kind === 'interface') body.appendChild(renderIface(r.c));
      else if (r.kind === 'member') body.appendChild(renderMember(r.c, r.m));
      else if (r.kind === 'equipment') body.appendChild(renderEquip(r.e));
      else if (r.kind === 'error') body.appendChild(renderDiagDef(r.g || r.id));
      else if (r.kind === 'record') body.appendChild(dv().renderRecord(r.r));
      else if (r.kind === 'remote') body.appendChild(remoteCard(r));
      else body.appendChild(unavailableCard(r));
      for (const c of lst.children) c.classList.toggle('on', c.dataset.k === sel.open);
      roveAll();
    };
    const run = () => {
      sel.q = q.value;
      lst.innerHTML = '';
      const rs = docSearch(t.id, q.value);
      if (!q.value.trim()) { lst.appendChild(G.note('Enter a reference.')); body.innerHTML = ''; return; }
      if (!rs.length) { lst.appendChild(G.note('Nothing held at this terminal matches. The shared index at Operations lists every manual and its terminal.')); body.innerHTML = ''; return; }
      for (const r of rs) lst.appendChild(G.row(KIND_LABEL[r.kind], [r.id, r.title ? ' · ' + r.title : '', r.matched.length ? ' · matched ' : '', r.matched.length ? OPS.grid.strong('match', r.matched.join(' · ')) : ''], null, { item: r.key, opens: true, onclick: () => open(r) }));
      open(rs.find((r) => r.key === sel.open) || rs[0]);
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(q._t); run(); } });
    q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(run, 160); });
    const bar = G.row('Reference', q, G.button('Search', run));
    bar.setAttribute('data-region', '');
    main.appendChild(G.stack(G.panel('Search documents', [bar, lst]), body));
    run();
  };
  RENDER.manuals = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id), G = OPS.grid;
    main.innerHTML = '';
    const man = heldHere(t.id).sort((a, b) => a.id.localeCompare(b.id));
    if (!man.length) { unavailable(main, 'No manuals held here.'); return; }
    const body = el('div', { class: 'og-stack', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'man-detail', 'aria-label': 'Manual' });
    if (!sel.man || !man.some((d) => d.id === sel.man)) sel.man = man[0].id;
    const lst = G.list(man.map((d) => G.row('rev ' + d.rev, [d.ref || d.id, ' · ' + d.title], null, { item: 'man:' + d.id, on: d.id === sel.man, opens: true, onclick: () => { sel.man = d.id; show(); } })), { keep: 'man-list', label: 'Manuals' });
    const show = () => { body.innerHTML = ''; body.appendChild(renderManual(man.find((d) => d.id === sel.man))); body.scrollTop = 0; for (const c of lst.children) c.classList.toggle('on', c.dataset.k === 'man:' + sel.man); roveAll(); };
    body.appendChild(renderManual(man.find((d) => d.id === sel.man)));
    main.appendChild(G.stack(G.panel('Manuals held here', [lst]), body));
  };
  // Note: catalogue groups are the registered owners of the codes, headed by the owner's human title (OPS.diag.owner); an owner without a title falls back to its interfaces and code families.
  function errorGroups(codes) {
    const ifs = new Map();
    for (const c of OPS.catalog.list()) for (const e of [].concat(c.errors || [], ...Object.values(c.members || {}).map((m) => m.errors || []))) { if (!ifs.has(e)) ifs.set(e, new Set()); ifs.get(e).add(c.code); }
    const out = new Map();
    for (const code of codes) {
      const d = OPS.diag.get(code);
      const fam = (/^([A-Z]-[A-Z]+)-/.exec(code) || [null, code])[1];
      const k = d && d.owner || fam;
      if (!out.has(k)) out.set(k, { key: k, codes: [], ifaces: new Set(), fams: new Set() });
      const g = out.get(k);
      g.codes.push(code);
      g.fams.add(fam);
      for (const i of ifs.get(code) || []) g.ifaces.add(i);
    }
    const few = (set, n) => { const a = [...set]; return a.slice(0, n).join(', ') + (a.length > n ? ' and ' + (a.length - n) + ' more' : ''); };
    return [...out.values()].sort((a, b) => a.key.localeCompare(b.key)).map((g) => Object.assign(g, { label: OPS.diag.owner(g.key) || ((g.ifaces.size ? 'Interfaces ' + few(g.ifaces, 3) + ' · ' : '') + 'codes ' + few(g.fams, 4)) }));
  }
  // Note: one "Error catalogue" heading for the view; groups and entries stay collapsed until Enter; a filter opens the groups it matches and a single match opens its entry; the filter is kept in the terminal selection so Back restores it.
  RENDER.errors = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id), G = OPS.grid;
    sel.eg = sel.eg || {}; sel.eo = sel.eo || {};
    main.innerHTML = '';
    const D = OPS.content.docs;
    const codes = D.heldErrors(t.id);
    if (!codes.length) { unavailable(main, 'No error references held here.'); return; }
    const f = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': 'Filter errors', placeholder: 'Filter by code, title or device' });
    f.value = sel.ef || '';
    const count = el('span');
    const box = el('div', { class: 'og-stack', 'data-list': '', 'data-region': '' });
    const draw = () => {
      sel.ef = f.value;
      box.innerHTML = '';
      const filtered = !!f.value.trim();
      const shown = codes.filter((c) => D.errorMatches(c, f.value));
      count.textContent = shown.length === codes.length ? codes.length + ' entries' : shown.length + ' of ' + codes.length + ' entries';
      if (!shown.length) box.appendChild(G.note('No entry matches the filter.'));
      for (const g of errorGroups(shown)) {
        const gOpen = sel.eg[g.key] === undefined ? filtered : sel.eg[g.key];
        // Note: no lead: the owner key is a chapter id, not a word for the player (RC17-ui-4).
        const head = G.row('', g.label, g.codes.length + (g.codes.length === 1 ? ' entry' : ' entries'), { item: 'errg:' + g.key, onclick: () => keepFocus(() => { sel.eg[g.key] = !gOpen; draw(); }) });
        head.setAttribute('data-group', g.key);
        head.setAttribute('aria-expanded', gOpen ? 'true' : 'false');
        const rows = [head];
        if (gOpen) for (const code of g.codes) {
          const d = OPS.diag.get(code);
          const eOpen = sel.eo[code] === undefined ? shown.length === 1 : sel.eo[code];
          const r = G.row(code, d && d.title && d.title !== code ? d.title : 'Definition unavailable', d && d.reporter || null, { item: 'err:' + code, indent: 1, on: eOpen, onclick: () => keepFocus(() => { sel.eo[code] = !eOpen; draw(); }) });
          r.setAttribute('aria-expanded', eOpen ? 'true' : 'false');
          rows.push(r);
          if (eOpen) rows.push(renderDiagDef(d || code, 'h3'));
        }
        box.appendChild(G.panel(null, rows));
      }
      roveAll();
    };
    f.addEventListener('input', () => { clearTimeout(f._t); f._t = setTimeout(draw, 120); });
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(f._t); draw(); } });
    const bar = G.row('Filter', f, count);
    bar.setAttribute('data-region', '');
    main.appendChild(G.stack(G.panel('Error catalogue', [bar]), box));
    draw();
  };

  // -- stores terminal
  RENDER.stock = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id), G = OPS.grid;
    main.innerHTML = '';
    const St = OPS.stores && OPS.stores.search ? OPS.stores : null;
    if (!St) { unavailable(main, 'Inventory service not responding.'); return; }
    const q = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': 'Search stock', placeholder: 'Name, code or location' });
    q.value = sel.q || '';
    const lst = G.list([], { keep: 'stock-list', label: 'Stock records', tall: true });
    const body = el('div', { class: 'og-stack', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'stock-detail', 'aria-label': 'Stock record' });
    // Note: multi-line values become consecutive rows under one lead.
    const kv = (k, v) => String(v).split('\n').map((line, i) => G.row(i ? '' : k, line, null));
    const open = (id) => {
      sel.item = id;
      body.innerHTML = '';
      const it = safe(() => St.item(id), null);
      for (const c of lst.children) c.classList.toggle('on', c.dataset.id === id);
      roveAll();
      if (!it) { body.appendChild(G.panel(id, [G.note('Record unavailable.')])); return; }
      const spec = it.spec && typeof it.spec === 'object' ? Object.entries(it.spec).map(([k, v]) => k + ' ' + fmtVal(v)).join(' · ') : it.spec || '—';
      const res = Array.isArray(it.reservation) ? (it.reservation.length ? it.reservation.map((r) => r.text || [r.state, r.job, r.by, fmtT(r.t)].filter(Boolean).join(' · ')).join('\n') : 'none') : it.reservation ? (typeof it.reservation === 'object' ? [it.reservation.by || it.reservation.op || it.reservation.job, it.reservation.qty !== undefined ? 'qty ' + it.reservation.qty : null, it.reservation.t !== undefined ? fmtT(it.reservation.t) : null].filter(Boolean).join(' · ') : String(it.reservation)) : 'none';
      const loc = it.location && typeof it.location === 'object' ? [it.location.store, it.location.locker, it.location.slot, it.location.area, it.location.room].filter(Boolean).join(' · ') : it.location || '—';
      const rows = [];
      for (const [k, v] of [['Item', it.name || '—'], ['Model', it.model || '—'], ['Category', it.category || '—'], ['Declared types', (it.types || []).join(', ') || '—'], ['Specification', spec], ['Compatibility', it.compatibility ? [it.compatibility.class ? 'class ' + it.compatibility.class : null, it.compatibility.connector ? 'connector ' + it.compatibility.connector : null, it.compatibility.for ? 'for ' + it.compatibility.for : null].filter(Boolean).join(' · ') || '—' : '—'], ['Recorded quantity', fmtVal(it.qty) + ' (record, not a fresh count)'], ['Locker', it.lockerLabel ? it.lockerLabel + (it.store ? ' · ' + it.store : '') : loc], ['Consulted at', it.consult ? it.consult.label : '—'], ['Reservation', res], ['Last test (record)', it.lastTest ? [it.lastTest.result, it.lastTest.when, it.lastTest.source].filter(Boolean).join(' · ') : 'none recorded'], ['Last count (record)', it.lastCount ? [it.lastCount.result, it.lastCount.when, it.lastCount.source].filter(Boolean).join(' · ') : 'none recorded']]) rows.push(...kv(k, v));
      rows.push(G.note('Inventory record. A recorded test is not a present observation; viewing this record reserves nothing and starts no retrieval.'));
      // Note: H4a: a failed retrieval shows what was requested and the count corrected by that observation, and nothing before it.
      const fails = (Array.isArray(it.retrievalFailures) ? it.retrievalFailures : []).map((f) => G.row(f.when, `E-STO-0303 · requested ${f.requested} · found none at recorded location · record corrected ${f.recordedBefore} to ${f.correctedTo}`, f.job || f.op));
      const ch = (it.condition || []).slice().sort((a, b) => (b.t || 0) - (a.t || 0)).map((c) => G.row(fmtT(c.t) + (Number.isFinite(c.t) ? ' (' + fmtAge(OPS.clock.t - c.t) + ' ago)' : ''), fmtVal(c.result) + (c.note ? ' · ' + c.note : ''), c.source || null));
      body.appendChild(G.stack(G.panel(it.id, rows), G.panel('Failed retrieval', fails, { accent: fails.length > 0 }), G.panel('Condition and test history', ch), accessCard(t, it)));
      relink(lst); relink(body);
    };
    const run = () => {
      sel.q = q.value;
      lst.innerHTML = '';
      const rs = safe(() => St.search(q.value.trim()), []) || [];
      if (!rs.length) { lst.appendChild(G.note('No matching stock records.')); body.innerHTML = ''; return; }
      for (const r of rs.slice(0, 120)) {
        const row = G.row(r.qty !== undefined ? 'qty ' + fmtVal(r.qty) : '', [r.id, ' · ' + [r.name, r.model].filter(Boolean).join(' · ')], r.category || null, { item: 'stock:' + r.id, opens: true, onclick: () => open(r.id) });
        row.setAttribute('data-id', r.id);
        lst.appendChild(row);
      }
      open(rs.some((r) => r.id === sel.item) ? sel.item : rs[0].id);
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(q._t); run(); } });
    q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(run, 160); });
    const bar = G.row('Search', q, G.button('Search', run));
    bar.setAttribute('data-region', '');
    main.appendChild(G.stack(G.panel('Stock catalogue', [G.note('Search by stock ID, item name, model or category.'), bar, lst]), body));
    run();
  };

  // Note: route/access readings for a stock location: current observations along the robot retrieval route, kept apart from the inventory entry.
  const LOCKER_NODE = { A: 'stores.locker_a', B: 'stores.locker_b', C: 'stores.locker_c', D: 'stores.locker_d', V: 'stores.vault', R: 'stores.returns', Q: 'stores.aqua', F: 'fab.output' };
  function routeTo(to, from) {
    const Sv = OPS.services;
    if (!Sv || !Sv.NODES || !Sv.EDGES || !Sv.NODES[to] || !Sv.NODES[from]) return null;
    const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
    for (;;) {
      let best = null, bd = Infinity;
      for (const [n, d] of dist) if (!done.has(n) && d < bd) { best = n; bd = d; }
      if (best === null) return null;
      if (best === to) break;
      done.add(best);
      for (const e of Sv.EDGES) {
        if (e.kind === 'ext') continue;
        const o = e.a === best ? e.b : e.b === best ? e.a : null;
        if (!o) continue;
        const d = bd + (e.len || 1);
        if (d < (dist.has(o) ? dist.get(o) : Infinity)) { dist.set(o, d); prev.set(o, { n: best, e }); }
      }
    }
    const legs = [];
    for (let c = to; prev.has(c); c = prev.get(c).n) legs.unshift({ from: prev.get(c).n, to: c, e: prev.get(c).e });
    return legs;
  }
  function accessCard(t, it) {
    const Sv = OPS.services, G = OPS.grid;
    const node = LOCKER_NODE[String(it.locker || '').toUpperCase()] || null;
    const title = 'Route and access readings · current observations';
    const svcNote = it.access ? G.row('Service note', 'Inventory service note: ' + it.access, null) : null;
    if (!Sv || !Sv.NODES || !node || !Sv.NODES[node]) return G.panel(title, [G.note('No route map entry for this location at this console.'), svcNote]);
    const legs = node === 'bay.fab' ? [] : routeTo(node, 'bay.fab') || [];
    const N = (id) => (Sv.NODES[id] ? Sv.NODES[id].label : id);
    const path = [legs.length ? legs[0].from : node, ...legs.map((l) => l.to)];
    const rows = [G.note('Separate from the inventory entry above. Readings along the robot retrieval route from the Fabrication Hall robot bay, as observed from this console now.')];
    // Note: the route reads top to bottom, one node per row, from the stock location to the robot bay.
    path.forEach((id, i) => rows.push(G.row(i ? '' : 'Route', N(id), i === 0 ? 'location' : i === path.length - 1 ? 'robot bay' : 'step ' + i)));
    const row = (what, field, s, note) => rows.push(G.row(what, `${field}: ${s ? fmtVal(s.v) : note || '—'}${s ? ' · ' + (s.src || 'source not reported') + ' · ' + fmtT(s.t) + ' (' + fmtAge(OPS.age(s)) + ')' : ''}`, s ? s.quality : 'none', { strong: s && s.quality === 'good' ? null : 'attention', cell: 'trail' }));
    const readDev = (what, id, fields) => {
      const dev = OPS.equip.get(id);
      if (!dev) { row(what, id, null, 'not registered'); return; }
      for (const f of fields) { const { s, reach } = readField(t.id, dev, f); row(what, id + '.' + f, s, reach ? 'no reading' : 'no path from this console'); }
    };
    const buses = new Set();
    for (const id of path) { const n = Sv.NODES[id]; if (n && n.bus) buses.add(n.bus); else if (n && Number.isFinite(n.sector)) buses.add('power.bus.s' + (n.sector + 1)); }
    for (const l of legs) {
      if (l.e.boundary) readDev(N(l.e.boundary), l.e.boundary, ['position', 'sealed', 'blocked']);
      if (l.e.kind === 'lift') row(N(l.from) + ' to ' + N(l.to), 'lift car state', null, 'no telemetry registered for this lift');
    }
    for (const b of buses) readDev('supply ' + b.replace('power.bus.', 'bus '), b, ['voltage']);
    rows.push(svcNote);
    rows.push(G.note('These readings do not establish that the location is reachable, that the item is present or that a robot can complete a retrieval.'));
    return G.panel(title, rows);
  }

  // -- operational information terminals: records and notices through reachable stores
  function recText(r) {
    const d = r.data;
    if (typeof d === 'string') return d;
    if (d && typeof d.text === 'string') return d.text;
    if (d && typeof d.body === 'string') return (d.title ? d.title + '\n\n' : '') + d.body;
    if (d !== null && d !== undefined) return safe(() => JSON.stringify(d, null, 2), String(d));
    return '';
  }
  function fmtRecord(r) {
    const pv = r.provenance || {};
    return [`${r.id} · ${r.type}${r.category ? ' · ' + r.category : ''}`, r.title && r.title !== r.id ? r.title : null, `Source ${pv.source || '—'} · recorded ${fmtT(pv.t)}${pv.note ? ' · ' + pv.note : ''}`].filter(Boolean).join('\n') + '\n\n' + recText(r);
  }
  // Note: a record is offered where CONTENT placed it (readAt) or, for received and evidence material, wherever a surviving copy is reachable.
  function recordsAt(tid, filter) {
    const t = OPS.term.get(tid);
    const out = [];
    for (const r of OPS.records.list((x) => (!filter || filter(x)))) {
      const here = Array.isArray(r.readAt) ? r.readAt.includes(tid) : (r.category === 'comms' || r.type === 'RX_PACKAGE' || /^records\.incoming\./.test(r.id));
      if (!here) continue;
      const copies = r.copies || [];
      const live = copies.filter((c) => c.ok !== false && OPS.nodeAlive(c.store) && reachable(t.node, c.store));
      out.push({ r, ok: copies.length === 0 || live.length > 0, live, copies });
    }
    return out;
  }
  // Note: G21.7: one category map splits the record set into a Records side and a Notices side; a terminal's list tab prints exactly one side.
  const NOTICE_SIDE = { cats: new Set(['notice', 'schedule', 'roster']), types: /^(NOTICE|SCHEDULE|ROSTER)$/ };
  const isNoticeRecord = (r) => NOTICE_SIDE.cats.has(r.category) || NOTICE_SIDE.types.test(String(r.type || ''));
  const RECORD_SIDES = { records: (r) => !isNoticeRecord(r), notices: isNoticeRecord, all: () => true };
  // Note: a terminal with a Notices tab keeps notices out of its Records tab; a terminal with one list tab (ops, stores) prints the whole set.
  const recordSide = (t, view) => (view === 'notices' ? 'notices' : hasView(t, 'notices') ? 'records' : 'all');
  const FORCE_S = 14 * 86400;
  // Note: assumption, no record carries a validity date, so a notice stays in force 14 days after posting unless it names validUntil or supersededBy; schedules and rosters are standing.
  const inForce = (r, now, at) => !r.supersededBy && (Number.isFinite(r.validUntil) ? r.validUntil >= now : (r.category === 'notice' || /^NOTICE$/.test(String(r.type))) ? now - at <= FORCE_S : true);
  // Note: arrival = when the first live copy was stored here; a seeded record falls back to its recorded time.
  const arrivalT = (r) => { const ts = (r.copies || []).map((c) => c.t).filter(Number.isFinite); return ts.length ? Math.min(...ts) : (r.provenance || {}).t; };
  // Note: only a record that arrived during the run can be unread; the seeded archive is not news. Opening it in this console marks it read (persisted with the ui part).
  const readKey = (tid, id) => tid + '|' + id;
  const isUnread = (tid, r) => (OPS.reception ? OPS.reception.unread(r, (id) => ui.read.has(readKey(tid, id))) : Number.isFinite(arrivalT(r)) && arrivalT(r) >= 0 && !ui.read.has(readKey(tid, r.id)));
  function recordsView(main, t, view) {
    const sel = S(t.id), G = OPS.grid;
    const side = recordSide(t, view);
    const key = view === 'notices' ? 'recN' : 'rec';
    main.innerHTML = '';
    const q = el('input', { type: 'text', placeholder: 'filter', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': side === 'notices' ? 'Filter notices' : 'Filter records' });
    q.value = sel[key + 'q'] || '';
    const lst = G.list([], { keep: key + '-list', label: side === 'notices' ? 'Notices and schedules' : 'Records', tall: true });
    const body = el('div', { class: 'og-stack', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': key + '-detail', 'aria-label': 'Record' });
    const all = recordsAt(t.id, (r) => r.category !== 'config' && !/_CFG$/.test(r.type) && RECORD_SIDES[side](r)).sort((a, b) => (arrivalT(b.r) || 0) - (arrivalT(a.r) || 0) || String(a.r.id).localeCompare(String(b.r.id)));
    const item = (x) => {
      const r = x.r, at = arrivalT(r), cat = r.category || r.type;
      const trail = !x.ok ? [cat + ' · ', G.strong('attention', 'unavailable')] : side !== 'notices' && isUnread(t.id, r) ? [G.strong('attention', 'unread'), ' · ' + cat] : cat;
      return G.row(fmtT(at), r.title || r.id, trail, { item: key + ':' + r.id, on: sel[key] === r.id, opens: true, onclick: () => keepFocus(() => { sel[key] = r.id; ui.read.add(readKey(t.id, r.id)); draw(); }) });
    };
    const draw = () => {
      sel[key + 'q'] = q.value;
      lst.innerHTML = '';
      const f = q.value.trim().toLowerCase();
      const vis = all.filter((x) => !f || `${x.r.id} ${x.r.type} ${x.r.title} ${x.r.category || ''} ${x.r.location || ''}`.toLowerCase().includes(f));
      if (!vis.length) { lst.appendChild(G.note(side === 'notices' ? 'No notices or schedules available through this console.' : 'No records available through this console.')); body.innerHTML = ''; return; }
      if (side === 'notices') {
        // Note: the board: In force first, Earlier below; a group without entries prints no heading.
        const now = OPS.clock.t;
        for (const [name, want] of [['In force', true], ['Earlier', false]]) {
          const grp = vis.filter((x) => inForce(x.r, now, arrivalT(x.r)) === want);
          if (!grp.length) continue;
          lst.appendChild(G.sub(name));
          for (const x of grp) lst.appendChild(item(x));
        }
      } else for (const x of vis) lst.appendChild(item(x));
      const cur = vis.find((x) => x.r.id === sel[key]) || vis[0];
      sel[key] = cur.r.id;
      for (const c of lst.children) if (c.dataset && c.dataset.k) c.classList.toggle('on', c.dataset.k === key + ':' + cur.r.id);
      body.innerHTML = '';
      const r = cur.r, pv = r.provenance || {};
      const rows = [];
      for (const [k, v] of [['Record', r.id + ' · ' + r.type], ['Category', (r.category || '—')], ['Location', r.location || '—']]) rows.push(G.row(k, v, null));
      // Note: C-005: Source, Produced, Received at, Copy held, Consult at, Claims and Reception are separate rows from the provenance view (87r), never from the record text.
      const rf = safe(() => OPS.recordFacts(r.id), null);
      const WARN = new Set(['unknown', 'partial', 'lost', 'degraded', 'corrupt', 'absent-at-source', 'lost-copy', 'mismatch', 'none']);
      if (rf) for (const f of rf.rows) rows.push(G.row(f.label, f.value, WARN.has(f.state) && f.label !== 'Claims' ? G.strong('attention', String(f.state).replace(/-/g, ' ')) : null));
      else for (const [k, v] of [['Source', pv.source || '—'], ['Recorded', fmtT(pv.t) + (Number.isFinite(pv.t) ? ' (' + fmtAge(OPS.clock.t - pv.t) + ' ago)' : '')]]) rows.push(G.row(k, v, null));
      if (pv.note) rows.push(G.row('Note', pv.note, null));
      if (cur.copies.length) cur.copies.forEach((c, i) => rows.push(G.row(i ? '' : 'Copies', c.store, cur.live.includes(c) ? 'read' : 'no response', { strong: cur.live.includes(c) ? null : 'attention', cell: 'trail' })));
      else rows.push(G.row('Copies', 'local', null));
      rows.push(cur.ok ? G.code(recText(r)) : G.row('Contents', 'No surviving copy reachable from this console · contents unavailable', null));
      body.appendChild(G.panel(r.title || r.id, rows));
      relink(lst); relink(body);
    };
    q.addEventListener('input', () => { draw(); roveAll(); });
    const bar = G.row('Filter', q, null);
    bar.setAttribute('data-region', '');
    const title = side === 'notices' ? 'Notices and schedules · in force and earlier' : t.role === 'stores' ? 'Store records · held at this store' : side === 'records' ? 'Records · newest arrival first, with provenance' : 'Station records · through reachable record stores, with provenance';
    main.appendChild(G.stack(G.panel(title, [bar, lst]), body));
    draw();
  }
  RENDER.records = (main, t, full) => { if (full) recordsView(main, t, 'records'); };
  RENDER.notices = (main, t, full) => { if (full) recordsView(main, t, 'notices'); };

  // Note: every view render (click, key or the 1 s live refresh) keeps keyboard focus, caret and list scroll on the same control.
  // Note: documentation views keep their own manual references (refNodes); every other view prints ids as refs (C-011 AC-nav-1).
  const DOC_VIEWS = new Set(['search', 'manuals', 'errors', 'docindex']);
  for (const k of Object.keys(RENDER)) {
    const f = RENDER[k];
    RENDER[k] = (main, t, full) => {
      const st = ui.open && ui.root ? snapFocus() : null;
      const G = gridHost();
      if (!G || DOC_VIEWS.has(k)) (G ? G.noRefs : (x) => x())(() => f(main, t, full));
      else { f(main, t, full); G.linkify(main); }
      if (G && G.polish) G.polish(main);
      if (ui.open) decorateKeys();
      if (st && ui.open) restoreFocus(st);
      if (ui.open) drawSoftKeys();
    };
  }

  // ------------------------------------------------------------ terminal placement in the world
  const R = C.R_FLOOR;
  const wrapD = (d) => { const L = 2 * Math.PI * R; return ((((d + L / 2) % L) + L) % L) - L / 2; };
  function obstacleHit(s, y, base, margin) {
    const near = safe(() => H.phys.obstaclesNear('ring', s, y, 3), []) || [];
    for (const o of near) {
      const ob = o.rho0 === undefined ? R : o.rho0;
      if (Math.abs(ob - base) > 1.2) continue;
      const ds = wrapD(s - o.s), dy = y - o.y;
      if (o.type === 'circle') { if (Math.hypot(ds, dy) < o.r + margin) return o; }
      else {
        const ca = Math.cos(o.angle || 0), sa = Math.sin(o.angle || 0);
        const ls = ds * ca + dy * sa, ly = -ds * sa + dy * ca;
        if (Math.abs(ls) < o.hw + margin && Math.abs(ly) < o.hd + margin) return o;
      }
    }
    return null;
  }
  function floorOk(s, y, base) {
    const p = H.geo.cyl(s / R, y, base - 1.0);
    const g = safe(() => H.phys.groundBelow(p), null);
    return !!g && Math.abs(g.rho - base) < 0.25;
  }
  function doorNear(s, y, base) {
    for (const d of (H.ring && H.ring.doors) || []) {
      const db = d.base === undefined ? R : d.base;
      if (Math.abs(db - base) > 1.5) continue;
      if (Math.hypot(wrapD(s - d.s), y - d.y) < 2.2) return true;
    }
    return false;
  }
  // Note: candidate = console floor centre (s, y), facing n = [nT, nY] (unit, toward the operator).
  function spotFree(c, base, hw = 0.62, hd = 0.3) {
    const [nT, nY] = c.n, wT = -nY, wY = nT;
    for (let a = -1; a <= 1; a += 0.5) for (const b of [-hd, 0, hd]) {
      const s = c.s + wT * a * hw + nT * b, y = c.y + wY * a * hw + nY * b;
      if (obstacleHit(s, y, base, 0.04)) return false;
    }
    for (const [da, db] of [[0, 1.05], [0.35, 1.05], [-0.35, 1.05], [0, 1.4]]) {
      const s = c.s + wT * da + nT * db, y = c.y + wY * da + nY * db;
      if (obstacleHit(s, y, base, 0.12) || !floorOk(s, y, base)) return false;
    }
    if (!floorOk(c.s, c.y, base)) return false;
    if (doorNear(c.s + nT * 1.0, c.y + nY * 1.0, base) || doorNear(c.s, c.y, base)) return false;
    return true;
  }
  function roomCandidates(r, OFF = 0.62) {
    const out = [], inw = r.inw, yH = r.y1 - 1.5 * inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), yF = yH + inw * depth;
    const ref = r.door === null || r.door === undefined ? r.sc : r.door;
    // Note: F4: consoles first on the door axis (far wall, then mid-room in deep rooms) so the screen and its role plate face the doorway; panels (small) keep the wall spots.
    if (OFF > 0.5) {
      if (depth >= 4.5) for (const ds of [0, 2.6, -2.6, 4.2, -4.2]) { const s = ref + ds; if (s >= r.s0 + 1.2 && s <= r.s1 - 1.2) out.push({ s, y: yF - inw * OFF, n: [0, -inw] }); }
      if (depth >= 8) for (const dy of [3.6, 4.4]) for (const ds of [0, 2.6, -2.6]) { const s = ref + ds; if (s >= r.s0 + 1.2 && s <= r.s1 - 1.2) out.push({ s, y: yH + inw * dy, n: [0, -inw], mid: true }); }
    }
    for (const ds of [2.6, -2.6, 3.8, -3.8, 5.2, -5.2, 7, -7, 9, -9]) {
      const s = ref + ds;
      if (s < r.s0 + 1.2 || s > r.s1 - 1.2) continue;
      out.push({ s, y: yH + inw * OFF, n: [0, inw] });
    }
    for (const [sw, nT] of [[r.s0, 1], [r.s1, -1]]) for (const dy of [2.4, 3.6, depth / 2, depth - 2, 1.3, 1.0]) {
      if (dy < 0.95 || dy > depth - 1.4) continue;
      out.push({ s: sw + nT * OFF, y: yH + inw * dy, n: [nT, 0] });
    }
    for (const ds of [0, 2.5, -2.5, 5, -5, 8, -8]) {
      const s = r.sc + ds;
      if (s < r.s0 + 1.2 || s > r.s1 - 1.2) continue;
      out.push({ s, y: yF - inw * OFF, n: [0, -inw] });
    }
    return out;
  }
  const taken = [];
  const placeDbg = {};
  // Note: walk-in check (PLAYTEST F1/F2): grid search from just inside the room door to the operator's stand point, player radius 0.36 m, other consoles included.
  const gridCache = new Map();
  function deskHit(q, s, y, m) {
    const ds = wrapD(s - q.s), dy = y - q.y, a = ds * q.n[0] + dy * q.n[1], b = -ds * q.n[1] + dy * q.n[0];
    return Math.abs(a) < (q.small ? 0.22 : 0.4) + m && Math.abs(b) < (q.small ? 0.4 : 0.68) + m;
  }
  // Note: walkable floor for the walk-in grid tolerates daises and steps (0.6 m, as the playtest grid does).
  function walkFloor(s, y, base) {
    const g = safe(() => H.phys.groundBelow(H.geo.cyl(s / R, y, base - 1.0)), null);
    return !!g && Math.abs(g.rho - base) < 0.6;
  }
  const WALK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function walkIn(r, base, c, small) {
    const inw = r.inw, yH = r.y1 - 1.5 * inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), yF = yH + inw * depth;
    const door = r.door === null || r.door === undefined ? r.sc : r.door;
    const cell = 0.2, s0 = r.s0 - 0.4, y0 = Math.min(yH, yF) - 0.4;
    const W = Math.ceil((r.s1 - r.s0 + 0.8) / cell) + 1, Hh = Math.ceil((Math.abs(yF - yH) + 0.8) / cell) + 1;
    const key = r.label + '|' + r.s0 + '|' + base;
    let occ = gridCache.get(key);
    if (!occ) { occ = new Int8Array(W * Hh).fill(-1); gridCache.set(key, occ); }
    const desks = taken.filter((q) => Math.abs(q.base - base) < 1 && q.s > r.s0 - 2 && q.s < r.s1 + 2).concat([{ s: c.s, y: c.y, n: c.n, small }]);
    // Note: SHADER-FIX (Q19): per-call memo of free() (desks are fixed within one call), so each cell is tested once; same answers, same search.
    const fm = new Int8Array(W * Hh);
    const free = (i, j) => {
      if (i < 0 || j < 0 || i >= W || j >= Hh) return false;
      const k = j * W + i;
      if (fm[k]) return fm[k] === 1;
      const s = s0 + i * cell, y = y0 + j * cell;
      if (occ[k] < 0) occ[k] = !walkFloor(s, y, base) || obstacleHit(s, y, base, 0.36) ? 1 : 0;
      const ok = occ[k] === 0 && !desks.some((q) => deskHit(q, s, y, 0.36));
      fm[k] = ok ? 1 : 2;
      return ok;
    };
    const sd = small ? 1.0 : 1.15;
    const st = [c.s + c.n[0] * sd, c.y + c.n[1] * sd], a0 = [door, yH + inw * 1.4];
    const ci = (s, y) => [Math.round((s - s0) / cell), Math.round((y - y0) / cell)];
    const [ai, aj] = ci(a0[0], a0[1]), [bi, bj] = ci(st[0], st[1]);
    if (bi < 0 || bj < 0 || bi >= W || bj >= Hh) return { ok: false };
    const dist = new Float32Array(W * Hh).fill(-1), q = [ai + aj * W];
    dist[ai + aj * W] = 0;
    let ok = false;
    for (let qi = 0; qi < q.length && qi < 60000; qi++) {
      const k = q[qi], i = k % W, j = (k - i) / W;
      if (i === bi && j === bj) { ok = true; break; }
      for (const [di, dj] of WALK_DIRS) {
        const i2 = i + di, j2 = j + dj, k2 = i2 + j2 * W;
        if (i2 < 0 || j2 < 0 || i2 >= W || j2 >= Hh || dist[k2] >= 0) continue;
        if (!(i2 === bi && j2 === bj) && !free(i2, j2)) continue;
        if (di && dj && (!free(i + di, j) || !free(i, j + dj))) continue;
        dist[k2] = dist[k] + (di && dj ? 1.414 : 1) * cell;
        q.push(k2);
      }
    }
    if (!ok) return { ok: false };
    const straight = Math.hypot(st[0] - a0[0], st[1] - a0[1]);
    let los = true;
    const n = Math.ceil(straight / 0.15);
    for (let k = 1; k < n && los; k++) { const [i, j] = ci(a0[0] + ((st[0] - a0[0]) * k) / n, a0[1] + ((st[1] - a0[1]) * k) / n); if (!(i === bi && j === bj) && !free(i, j)) los = false; }
    return { ok: true, len: dist[bi + bj * W], straight, los };
  }
  // Note: G18: the console volume (half width hw + 0.3 for the header plates, half depth hd, floor to topH) must not cut any registered wall label, display or panel nor the 0.6 m in front of it; same rule as the station cabinets (H.ringKit.wallLabelCut).
  function wallLabelHit(c, base, hw, hd, topH) {
    if (!(H.ringKit && H.ringKit.wallLabelCut)) return null;
    const [nT, nY] = c.n, wT = -nY, wY = nT, pts = [];
    for (const a of [-(hw + 0.3), hw + 0.3]) for (const b of [-hd, hd]) for (const h of [0, topH]) pts.push(H.geo.cyl((c.s + wT * a + nT * b) / R, c.y + wY * a + nY * b, base - h));
    return H.ringKit.wallLabelCut(pts, base);
  }
  function choose(cands, base, label, small, room) {
    const near = (c) => taken.some((q) => Math.abs(q.base - base) < 1 && Math.hypot(wrapD(q.s - c.s), q.y - c.y) < 2.6);
    // Note: a console box never stands in an archway lane of a deck wing (arch partition +-1.9 m along s, arch span +-1 m across), so every published arch stays passable.
    const archLane = (c) => Object.values((H.ring && H.ring.wings) || {}).some((w) => w.deck && (w.arches || []).some((a) => Math.abs(wrapD(c.s - a.s)) < 1.9 && c.y > a.a - 1.0 && c.y < a.b + 1.0));
    const fits = (c) => !near(c) && !archLane(c) && !(small ? wallLabelHit(c, base, 0.42, 0.18, 2.1) : wallLabelHit(c, base, 0.62, 0.3, 2.5)) && (small ? spotFree(c, base, 0.42, 0.18) : spotFree(c, base));
    // Note: rm-P1: wallClear records whether the chosen spot passed fits(); the fallback below records false and the wall-label audit fails on it.
    const mark = (c, clear) => (c ? Object.assign(c, { wallClear: clear }) : c);
    if (room) {
      const ok = [];
      const dbg = [];
      for (const c of cands) { if (!fits(c)) { dbg.push([+c.s.toFixed(1), +c.y.toFixed(1), 'blocked']); continue; } const w = walkIn(room, base, c, small); dbg.push([+c.s.toFixed(1), +c.y.toFixed(1), w.ok ? (w.los ? 'los' : 'walk ' + w.len.toFixed(1)) : 'no path']); if (w.ok) ok.push({ c, w }); }
      placeDbg[label] = dbg;
      // Note: prefer a spot seen straight from the door, then a short walk, then any reachable spot.
      // Note: the Operations room's far wall carries the big wall display; keep its console off that wall.
      const okP = label === 'term.ops.main' && ok.some((x) => x.c.n[1] !== -room.inw || x.c.mid) ? ok.filter((x) => x.c.n[1] !== -room.inw || x.c.mid) : ok;
      const pick = okP.find((x) => x.w.los) || okP.find((x) => x.w.len <= 2.5 * x.w.straight + 4) || okP[0];
      if (pick) return mark(pick.c, true);
      H.warn('ops-ui: no console spot reachable from the door for ' + label);
    }
    for (const c of cands) if (fits(c)) return mark(c, true);
    H.warn('ops-ui: no free console spot for ' + label + '; using the first candidate');
    return mark(cands[0] || null, false);
  }
  function placeAll() {
    const W = (H.ring && H.ring.wings) || {};
    const FR = C.HOME_CORE ? C.HOME_CORE.floorRho : R + 10.5;
    const placements = [];
    for (const [id, { t }] of TS) {
      let cands = [], base = R, room = null;
      const small = t.role === 'panel';
      if (t.wing === 'deck') {
        // Note: open ring deck beside the hull service door position (SERVICES route node); face toward the deck centre line.
        const s0 = t.panel.s;
        for (const ds of [0, 2, -2, 4, -4, 6, -6, 9, -9]) for (const y of [-11, 11, -8, 8, -14, 14, -5, 5]) cands.push({ s: s0 + ds, y, n: [0, -Math.sign(y)] });
      } else if (t.wing === 'core') {
        const sP = C.HOME_CORE.portal.theta * R;
        base = FR;
        // Note: G18: the three preferred spots first, then the rest of the wall every 2.4 m, so a spot refused by the wall-label rule or an obstacle never leaves two consoles on one spot.
        const us = [-28.8, -33.6, -60.5];
        for (let u = -21.6; u >= -69.6; u -= 2.4) if (!us.some((v) => Math.abs(v - u) < 1.2)) us.push(u);
        for (const u of us) cands.push({ s: sP + u, y: -13 + 0.15 + 0.62, n: [0, 1] });
      } else if (t.wing === 'lobbyA') {
        // Note: Spoke A lobby around the lift tower at s = 0; a free deck spot facing the tower.
        const sT = H.geo.spokeTheta ? H.geo.spokeTheta(0) * R : 0;
        for (const [ds, dy] of [[9, 7], [-9, 7], [9, -7], [-9, -7], [12, 9], [-12, 9], [12, -9], [-12, -9], [14, 4], [-14, 4], [7, 11], [-7, 11]]) {
          const l = Math.hypot(ds, dy);
          cands.push({ s: sT + ds, y: dy, n: [-ds / l, -dy / l] });
        }
      } else {
        const w = W[t.wing];
        const r = w && w.rooms.find((q) => q.label === t.room);
        if (!r) { H.warn('ops-ui: room not found for ' + id + ' (' + t.wing + ' / ' + t.room + ')'); continue; }
        base = w.deck ? R : FR;
        cands = roomCandidates(r, small ? 0.36 : 0.62);
        // Note: F4: a service panel in a room that holds a console stands beside it (recognizable group), before the wall spots; a manuals terminal stands beside its programs terminal.
        if (small || t.role === 'doc') {
          const mates = taken.filter((q) => !q.small && Math.abs(q.base - base) < 1 && q.s > r.s0 && q.s < r.s1 && Math.abs(q.y - r.yc) < Math.abs(r.yc - (r.y1 - 1.5 * r.inw)) + 0.5), g = [];
          for (const q of mates) for (const off of (small ? [1.5, -1.5, 2.2, -2.2, 3.0, -3.0] : [2.7, -2.7, 3.4, -3.4])) g.push({ s: q.s - q.n[1] * off, y: q.y + q.n[0] * off, n: q.n.slice() });
          cands = g.concat(cands);
        }
        room = r;
      }
      const c = choose(cands, base, id, small, room);
      if (!c) continue;
      taken.push({ s: c.s, y: c.y, base, n: c.n, small });
      placements.push({ id, t, c, base });
    }
    return placements;
  }

  // ------------------------------------------------------------ props and screens
  const v3 = H.v3;
  function worldN(pos, n) { const tg = H.geo.tangent(pos); return v3.normalize([0, 0, 0], [tg[0] * n[0], n[1], tg[2] * n[0]]); }
  function drawScreen(ctx, w, h, St, pn) {
    const tid = pn.tid, t = OPS.term.get(tid);
    if (!t || !OPS.term.alive(tid)) { ctx.fillStyle = '#030405'; ctx.fillRect(0, 0, w, h); return; }
    const S2 = St || H.panel.STYLE;
    ctx.fillStyle = S2.bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = S2.accent; ctx.fillRect(0, 0, w, 5);
    ctx.fillStyle = S2.ink; ctx.textBaseline = 'top';
    ctx.font = `300 21px ${S2.sans}`;
    const words = t.label.toUpperCase().split(' ');
    let line = '', y = 20;
    for (const wd of words) { const tt = line ? line + ' ' + wd : wd; if (ctx.measureText(tt).width > w - 36 && line) { ctx.fillText(line, 18, y); y += 26; line = wd; } else line = tt; }
    ctx.fillText(line, 18, y);
    // Note: an equipment panel shows its device's own readings on the physical screen.
    if (t.role === 'panel') {
      const dev = OPS.equip.get(t.device);
      ctx.font = `15px ${S2.mono}`; ctx.fillStyle = S2.ink;
      let yy = y + 36;
      for (const f of dev ? t.panel.fields.slice(0, 3) : []) {
        const s = readField(tid, dev, f).s;
        if (!s) continue;
        ctx.fillText((f.replace(/_/g, ' ') + '            ').slice(0, 15) + fmtVal(s.v), 18, yy);
        yy += 20;
      }
    }
    ctx.fillStyle = S2.dim; ctx.font = `13px ${S2.mono}`;
    ctx.fillText((t.role === 'prog' ? 'PROGRAMMING · ' + t.caps.join(' · ') : t.role === 'doc' ? 'DOCUMENTATION' : t.role === 'stores' ? 'STORES CATALOGUE' : t.role === 'info' ? 'STATION RECORDS' : t.role === 'panel' ? 'EQUIPMENT PANEL · LOCAL CONTROLS' : 'OPERATIONS · MONITORING').toUpperCase(), 18, h - 58);
    ctx.fillText(tid + '   ' + OPS.clock.fmt().slice(-8), 18, h - 36);
    ctx.fillStyle = S2.rule; ctx.fillRect(18, h - 66, w - 36, 1);
  }
  // Note: SHADER-FIX (Q19): console screens not built yet; any within SCREEN_NEAR m of the camera is built before the frame draws, others one per frame after Ready.
  const screensPending = [], SCREEN_NEAR = 170;
  function buildScreen(q) {
    const pn = H.panel.create(384, 216, drawScreen, { brightness: 1.3, auto: true, range: 40 });
    pn.tid = q.id;
    pn.update(true);
    H.panel.place(pn, { pos: q.sp, normal: q.N, up: q.up, width: q.width, zone: C.ZONE_RING });
  }
  function flushScreens(all) {
    if (!screensPending.length) return;
    // Note: the camera moves to the player only in draw, so both count (a teleport or the first frame builds its surroundings at once).
    const cam = H.camera && H.camera.pos, pl = H.player && H.player.pos, R2 = SCREEN_NEAR * SCREEN_NEAR;
    for (let i = 0; i < screensPending.length; i++) {
      const q = screensPending[i];
      if (all || (!cam && !pl) || (cam && v3.distSq(cam, q.sp) < R2) || (pl && v3.distSq(pl, q.sp) < R2)) { screensPending.splice(i--, 1); try { buildScreen(q); } catch (e) { H.error('ops-ui screen ' + q.id, e); } }
    }
    for (let n = H.app.ready ? 1 : 0; n > 0 && screensPending.length; n--) { const q = screensPending.shift(); try { buildScreen(q); } catch (e) { H.error('ops-ui screen ' + q.id, e); } }
  }
  (H.app.flushDeferred || (H.app.flushDeferred = [])).push(() => flushScreens(true));
  (H.app.flushNear || (H.app.flushNear = [])).push(() => flushScreens(false));
  function buildProps(placements) {
    const mb = new H.MeshBuilder(8192);
    mb.setZone(C.ZONE_RING);
    const RBX = H.props && H.props.roundedBox ? (ctr, size, r) => H.props.roundedBox(mb, ctr, null, size, r, null, null, 1) : (ctr, size) => mb.box(ctr, size.map((x) => x / 2));
    // Note: local frame of geo.basis(pos, yaw): x toward the operator, y up, z along the desk width.
    const col = (hex, rough, metal = 0, emis = 0) => mb.setColor(hex, rough).setMat(metal, emis, 0);
    for (const { id, t, c, base } of placements) {
      const pos = H.geo.cyl(c.s / R, c.y, base);
      const up = H.geo.up(pos);
      const N = worldN(pos, c.n);
      const yaw = Math.atan2(c.n[1], c.n[0]);
      const panel = t.role === 'panel';
      mb.pushTransform(H.geo.basis(pos, yaw));
      if (!panel) {
        // Note: utilitarian white/grey desk (same palette as the ring's desks and cabinets); the only screen is the live terminal display.
        col(0x8d949b, 0.55); mb.box([0.02, 0.04, 0], [0.33, 0.04, 0.62]);
        col(0xdfe3e6, 0.45); RBX([0, 0.415, 0], [0.72, 0.67, 1.28], 0.018);
        col(0xc9d0d6, 0.4); RBX([0.03, 0.765, 0], [0.8, 0.03, 1.34], 0.01);
        col(0xa7afb6, 0.5); RBX([0.17, 0.787, 0], [0.17, 0.014, 0.46], 0.005);
        col(0xff7a1a, 0.4, 0, 0.08); mb.box([0.431, 0.74, 0], [0.002, 0.006, 0.6]);
        // Note: raised display on a post behind the desk; the live H.panel sits on its face.
        col(0xb4bbc1, 0.5); mb.box([-0.33, 0.97, 0], [0.03, 0.2, 0.05]);
        col(0xd3d9de, 0.45); RBX([-0.33, 1.4, 0], [0.05, 0.56, 0.94], 0.01);
        col(0xff7a1a, 0.4, 0, 0.3); mb.box([-0.33, 1.695, 0], [0.027, 0.012, 0.47]);
      } else {
        // Note: wall-standing equipment cabinet with its local display at eye height.
        col(0x8d949b, 0.55); mb.box([0, 0.04, 0], [0.19, 0.04, 0.36]);
        col(0xdfe3e6, 0.45); RBX([0, 0.97, 0], [0.4, 1.86, 0.76], 0.02);
        col(0xc9d0d6, 0.45); RBX([0.2, 0.62, 0], [0.012, 0.7, 0.62], 0.004);
        col(0xff7a1a, 0.4, 0, 0.3); mb.box([0.201, 1.86, 0], [0.004, 0.012, 0.36]);
        col(0x6a7178, 0.5); mb.box([0.215, 1.08, 0.27], [0.015, 0.05, 0.025]);
      }
      mb.popTransform();
      // Note: F4 role plate (PROGRAMS / MANUALS / machinery name) on top of the display post, readable from the room doorway; an equipment panel gets its header on the cabinet (V-047).
      if (H.ringKit && H.ringKit.consolePlate) H.ringKit.consolePlate(mb, c, base, t);
      const sp = v3.add([0, 0, 0], pos, v3.scale([0, 0, 0], up, panel ? 1.44 : 1.4));
      v3.add(sp, sp, v3.scale([0, 0, 0], N, panel ? 0.212 : -0.33 + 0.03));
      const standD = panel ? 1.0 : 1.15;
      const stand = [c.s + c.n[0] * standD, c.y + c.n[1] * standD];
      const standPos = H.geo.cyl(stand[0] / R, stand[1], base);
      const toScreen = v3.sub([0, 0, 0], sp, v3.add([0, 0, 0], standPos, v3.scale([0, 0, 0], up, 1.65)));
      const tg = H.geo.tangent(standPos);
      const lookYaw = Math.atan2(toScreen[1], v3.dot(toScreen, tg));
      const lookPitch = Math.asin(Math.max(-1, Math.min(1, v3.dot(v3.normalize([0, 0, 0], toScreen), H.geo.up(standPos)))));
      Object.assign(t, { pos, normal: N, s: c.s, y: c.y, wallClear: c.wallClear, base, screen: sp, stand: standPos, look: [lookYaw, lookPitch] });
      // Note: SHADER-FIX (Q19): the screen canvas is built in update() (near the camera before it is drawn, the rest after the first frame).
      if (H.panel && H.panel.create) screensPending.push({ id, sp, N, up, width: panel ? 0.6 : 0.9 });
      const ang = Math.atan2(c.n[0], -c.n[1]);
      H.phys.addObstacles('ring', [{ type: 'box', s: c.s, y: c.y, hw: panel ? 0.4 : 0.68, hd: panel ? 0.22 : 0.4, angle: ang, hMax: panel ? 1.95 : 1.8, rho0: base, tag: 'ops-ui' }]);
    }
    if (mb.vertexCount) H.render.addStatic({ mesh: mb.upload(), castShadow: true, maxDist: 160 });
  }

  // ------------------------------------------------------------ interaction (E within ~2.2 m while looking at the screen)
  const tmpD = [0, 0, 0];
  const offer = { prompt: '', priority: 6 };
  let best = null;
  function interactTest(eye, look) {
    best = null;
    let bd = 1e9;
    for (const { t } of TS.values()) {
      const p = t.screen;
      if (!p) continue;
      tmpD[0] = p[0] - eye[0]; tmpD[1] = p[1] - eye[1]; tmpD[2] = p[2] - eye[2];
      const d = Math.hypot(tmpD[0], tmpD[1], tmpD[2]);
      if (d > 2.4 || d < 0.2) continue;
      const n = t.normal;
      if (tmpD[0] * n[0] + tmpD[1] * n[1] + tmpD[2] * n[2] > 0) continue;
      const cs = (tmpD[0] * look[0] + tmpD[1] * look[1] + tmpD[2] * look[2]) / d;
      if (cs < (d < 1.3 ? 0.72 : 0.86)) continue;
      // Note: the screen most in line with the view wins (a nearer screen off to the side does not steal the prompt).
      const score = d * 0.08 - cs;
      if (score < bd) { bd = score; best = t; }
    }
    if (!best) return null;
    offer.prompt = OPS.term.alive(best.id) ? 'Use ' + best.label : best.label + ' · dark';
    return offer;
  }

  // ------------------------------------------------------------ module
  H.addModule({
    name: 'ops-ui',
    order: 98,
    label: 'Waking the consoles',
    init() {
      buildRoot();
      let placements = [];
      try { placements = placeAll(); buildProps(placements); } catch (e) { H.error('ops-ui placement', e); }
      for (const p of placements) {
        const k = Math.floor(H.geo.chunkOf(p.c.s / R) / 16) % 6;
        if (k !== p.t.sector) H.warn(`ops-ui: ${p.id} sits in sector ${k}, roster says ${p.t.sector}`);
      }
      if (H.interact) H.interact.add({ id: 'ops-terminals', test: interactTest, activate() { if (best && OPS.term.alive(best.id)) openConsole(best.id); } });
      H.events.on('pause', (e) => {
        // Note: fallback until 07-input ignores the pointer-lock loss caused by opening a console.
        if (e && e.paused && ui.open && performance.now() - ui.openedAt < 800 && !H.app.consolePauseGuard) H.app.setPaused(false);
      });
      OPS.persist.register('ui', UI_PART);
    },
    update() {
      if (screensPending.length) flushScreens(false);
      if (!ui.open) return;
      const now = H.time.real;
      if (!OPS.term.alive(ui.open)) {
        if (!ui.wasDark) { ui.wasDark = true; ui.main.innerHTML = ''; ui.main.appendChild(el('div', { class: 'unavail' }, 'Console unpowered · screen dark')); ui.nav.style.visibility = 'hidden'; }
        return;
      }
      if (ui.wasDark) { ui.wasDark = false; renderShell(); return; }
      if (now - ui.lastRefresh < 1) { flushRender(); return; }
      ui.lastRefresh = now;
      updateCwStrip();
      renderView(false);
    },
  });
})();
} catch (e) { __halcyonFileError("87-ops-ui.js", e); } }
