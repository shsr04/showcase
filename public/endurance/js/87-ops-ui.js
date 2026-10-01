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
      installPanelPrograms();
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
  function allPrograms() {
    const P = OPS.prog;
    if (!P || !P.list || !P.get) return [];
    const out = [];
    for (const v of safe(() => P.list(), []) || []) {
      const g = safe(() => P.get(v.id), null);
      const text = g && g.active ? g.active.text : '';
      out.push({ id: v.id, name: v.name, kind: v.kind, rev: v.activeRev, host: v.host, subsystem: v.subsystem, running: v.running, f: srcFacts(v.id, v.activeRev, text) });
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
  function controlLines(rec) {
    if (!rec) return [];
    const tl = (x) => (OPS.term.get(x) || {}).label || x;
    const L = [`Control    ${rec.id}${rec.label && rec.label !== rec.id ? ' · ' + rec.label : ''}`, `Kind       ${rec.kind || '—'}${rec.interfaces.length ? ' · ' + rec.interfaces.join(', ') : ''}${rec.position !== null && rec.position !== undefined ? ' · position ' + rec.position : ''}`, `Events     ${rec.events.join(', ') || '—'}`, `Host       ${rec.host || '—'}${rec.hostReachable === false ? ' · NO PATH' : ''}${rec.bus ? ' · supply ' + rec.bus : ''}${rec.powered === false ? ' · UNPOWERED' : ''}`];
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
    else if (f.head === 'BINDING') L.push(`${f.on.map((o) => 'The next ' + o.event + ' of ' + o.source).join('; ') || 'The next event'} runs the saved binding${f.runs[0] ? ' → ' + f.runs[0] : ''}${f.repeat ? ' (repeat ' + f.repeat + ')' : ''}. Saving is not a press: nothing runs now.`);
    else if (f.on.length) L.push(`Subscribes to ${f.on.map((o) => o.source + ' ' + o.event).join(', ')}; installation is not that event, only the next one starts work.`);
    else if (f.when) L.push(f.edge ? 'EDGE trigger: only a new transition starts work; a condition already true does not.' : `LEVEL condition: checked at its next evaluation; if "${f.when}" already holds it starts work then.`);
    else if (f.sched) L.push(`Schedule ${f.sched}: the next scheduled time applies; Save does not fire it.`);
    else {
      const st = programStarts(id).filter((s) => !s.self);
      L.push('Save does not run this procedure. ' + (st.length ? 'It starts from: ' + st.map(startText).join('; ') + '.' : 'No binding or trigger names it; it runs only when another program RUNs it.'));
    }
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
      if (P.get(d.id)) continue;
      const text = d.text.join('\n');
      // Note: install only source the interpreter accepts (older interpreters without BINDING skip the bindings).
      const v = safe(() => L.validate(text, { program: d.id }), null);
      if (!v || !v.ok) { H.warn('ops-ui: panel program ' + d.id + ' not installed: ' + (v && v.diags ? v.diags.map((x) => x.code + ' ' + (x.msg || '')).join('; ') : 'validator fault')); continue; }
      safe(() => P.install({ id: d.id, name: d.id.replace(/^bind\./, ''), kind: d.kind || 'procedure', host: 'panel.thermal.pump_b', subsystem: 'thermal', rev: 1, text, by: 'installation record' }));
    }
  }
  OPS.consoles = { programStarts, startText, controls: controlsList, controlRecord, controlLines, save: saveProgram, lastSave: (id) => saveLog.get(id) || null, consequence, panelPress, panelControlId: (tid, member) => { const T = OPS.term.get(tid); return T && T.panel ? panelCtlId(T.panel, member) : null; } };

  if (typeof document === 'undefined' || !document.createElement || typeof window === 'undefined' || !window.getComputedStyle) return;

  // ------------------------------------------------------------ helpers
  const C = H.C;
  const fmtT = (t) => (Number.isFinite(t) ? OPS.clock.fmt(t) : '—');
  const fmtAge = (a) => (!Number.isFinite(a) ? '—' : a < 1 ? 'now' : a < 90 ? Math.round(a) + ' s' : a < 5400 ? Math.round(a / 60) + ' min' : a < 172800 ? (a / 3600).toFixed(1) + ' h' : Math.round(a / 86400) + ' d');
  const fmtDur = (a) => { if (!Number.isFinite(a)) return '—'; a = Math.max(0, a); const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s = Math.floor(a % 60); return (h ? h + ' h ' : '') + (h || m ? String(m).padStart(h ? 2 : 1, '0') + ' min ' : '') + (h ? '' : String(s).padStart(2, '0') + ' s'); };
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
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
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
  #ops-ws { position: fixed; left: 5vw; right: 5vw; top: 5vh; bottom: 6vh; z-index: 14; display: none; flex-direction: column; color: #1b2127;
    background: rgba(240, 243, 245, 0.975); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); border: 1px solid rgba(27,33,39,0.18); border-radius: 3px; box-shadow: 0 14px 50px rgba(0,0,0,0.45), 0 0 0 6px rgba(20,24,28,0.35);
    font: 300 12px/1.45 var(--font, system-ui, sans-serif); user-select: text; -webkit-user-select: text; outline: none; }
  body.ops-console #ops-ws { display: flex; }
  body.ops-console #hud-prompt, body.ops-console #hud-crosshair { visibility: hidden; }
  body.paused #ops-ws { display: none !important; }
  #ops-ws * { box-sizing: border-box; }
  #ops-ws { --cfs: 11.5px; }
  @media (max-width: 1400px) { #ops-ws { --cfs: 10.5px; } }
  #ops-ws .hd { display: flex; align-items: center; gap: 16px; padding: 8px 16px 7px; border-bottom: 1px solid rgba(27,33,39,0.14); background: #fbfcfc; }
  #ops-ws .hd .who { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; gap: 1px; }
  #ops-ws .hd .tl { font-weight: 300; font-size: 14px; line-height: 1.25; min-width: 0; letter-spacing: 0.12em; text-transform: uppercase; overflow-wrap: anywhere; }
  #ops-ws .hd .sub { color: #69737c; font-size: 11px; letter-spacing: 0.06em; min-width: 0; line-height: 1.3; }
  #ops-ws .hd .st { display: flex; flex-direction: column; align-items: flex-end; flex: none; gap: 2px; }
  #ops-ws .hd .st .row2 { display: flex; gap: 14px; align-items: baseline; }
  #ops-ws .hd .clk, #ops-ws .hd .esc, #ops-ws .hd .st .sub { white-space: nowrap; }
  @media (max-width: 1100px) {
    #ops-ws .hd { gap: 10px; padding: 6px 12px 5px; }
    #ops-ws .hd .tl { font-size: 12.5px; letter-spacing: 0.07em; }
    #ops-ws .hd .sub { font-size: 10.5px; letter-spacing: 0.03em; }
    #ops-ws .hd .esc .lv { display: none; }
    #ops-ws .nav { width: 128px; } #ops-ws .nav button { padding: 6px 10px 6px 12px; letter-spacing: 0.1em; }
    #ops-ws .main { padding: 10px 12px 12px; }
    #ops-ws .row.split { flex-direction: column; align-items: stretch; }
    #ops-ws .row.split > .lst { width: auto !important; max-height: 22vh !important; }
    #ops-ws .row.split > .grow { max-height: none !important; overflow: visible !important; }
    #ops-ws .cons { font-size: 10px !important; line-height: 1.35 !important; padding: 3px 6px !important; }
    #ops-ws .man pre.draw { font-size: 11px; }
  }
  #ops-ws .hd .clk { font-family: var(--mono, monospace); font-size: 12px; }
  #ops-ws .hd .esc { font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: #69737c; }
  #ops-ws .hd .esc b { display: inline-block; padding: 1px 5px; margin-right: 6px; border: 1px solid rgba(27,33,39,0.25); border-radius: 2px; font: 500 10px var(--mono, monospace); color: #1b2127; }
  #ops-ws .bd { flex: 1; display: flex; min-height: 0; }
  #ops-ws .nav { width: 150px; border-right: 1px solid rgba(27,33,39,0.12); padding: 10px 0; display: flex; flex-direction: column; gap: 1px; background: rgba(250,251,252,0.7); overflow: auto; }
  #ops-ws .nav button { all: unset; cursor: pointer; padding: 7px 16px; font-size: 10.5px; letter-spacing: 0.16em; text-transform: uppercase; color: #3b444c; }
  #ops-ws .nav button:hover { background: rgba(27,33,39,0.05); }
  #ops-ws .nav button.on { box-shadow: inset 3px 0 0 #ff7a1a; color: #1b2127; font-weight: 500; background: #fff; }
  #ops-ws .main { flex: 1; min-width: 0; overflow: auto; padding: 12px 16px 16px; }
  #ops-ws h3 { margin: 4px 0 8px; font-weight: 400; font-size: 10.5px; letter-spacing: 0.2em; text-transform: uppercase; color: #69737c; }
  #ops-ws h4 { margin: 10px 0 4px; font-weight: 500; font-size: 11px; letter-spacing: 0.08em; }
  #ops-ws .card { background: #fff; border: 1px solid rgba(27,33,39,0.12); border-radius: 2px; padding: 10px 12px; margin-bottom: 10px; }
  #ops-ws table { border-collapse: collapse; width: 100%; }
  #ops-ws th { text-align: left; font-weight: 400; font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: #69737c; padding: 3px 8px 3px 0; border-bottom: 1px solid rgba(27,33,39,0.14); }
  #ops-ws td { padding: 2px 8px 2px 0; border-bottom: 1px solid rgba(27,33,39,0.06); vertical-align: top; }
  #ops-ws .mono, #ops-ws td.v, #ops-ws code, #ops-ws pre { font-family: var(--mono, monospace); font-size: 11.5px; }
  #ops-ws pre { margin: 0; white-space: pre-wrap; }
  #ops-ws .dim { color: #69737c; }
  #ops-ws .acc { color: #d45f00; }
  #ops-ws .bad { color: #b3261e; }
  #ops-ws .q-good { color: #2e6b3a; } #ops-ws .q-stale { color: #9a6a00; } #ops-ws .q-none, #ops-ws .q-bad { color: #b3261e; }
  #ops-ws .row { display: flex; gap: 12px; align-items: flex-start; }
  #ops-ws .grow { flex: 1; min-width: 0; }
  #ops-ws button.b { font: 500 10px var(--font, sans-serif); letter-spacing: 0.14em; text-transform: uppercase; padding: 5px 10px; background: #fff; color: #1b2127; border: 1px solid rgba(27,33,39,0.22); border-radius: 2px; cursor: pointer; }
  #ops-ws button.b:hover { border-color: #ff7a1a; box-shadow: inset 3px 0 0 #ff7a1a; }
  #ops-ws button.b.pri { border-color: #ff7a1a; }
  #ops-ws button.b:disabled { opacity: 0.4; cursor: default; box-shadow: none; }
  #ops-ws input[type=text], #ops-ws input[type=number], #ops-ws select { font: 12px var(--mono, monospace); padding: 4px 6px; border: 1px solid rgba(27,33,39,0.22); border-radius: 2px; background: #fff; color: #1b2127; letter-spacing: 0; text-transform: none; }
  #ops-ws input:focus, #ops-ws select:focus, #ops-ws textarea:focus { outline: none; border-color: #ff7a1a; }
  #ops-ws .lst { border: 1px solid rgba(27,33,39,0.12); background: #fff; }
  #ops-ws .lst .it { padding: 5px 9px; border-bottom: 1px solid rgba(27,33,39,0.06); cursor: pointer; }
  #ops-ws .lst .it:hover { background: rgba(27,33,39,0.04); }
  #ops-ws .lst .it.on { box-shadow: inset 3px 0 0 #ff7a1a; background: #fafbfb; }
  #ops-ws .tag { display: inline-block; padding: 0 5px; margin-left: 6px; border: 1px solid rgba(27,33,39,0.2); border-radius: 2px; font: 9.5px var(--mono, monospace); color: #3b444c; }
  #ops-ws .unavail { padding: 30px; text-align: center; color: #69737c; letter-spacing: 0.1em; }
  #ops-ws .term { background: #fff; border: 1px solid rgba(27,33,39,0.14); padding: 6px 8px; height: 150px; overflow: auto; font: 11.5px/1.45 var(--mono, monospace); white-space: pre-wrap; }
  #ops-ws .prompt { display: flex; gap: 6px; margin-top: 4px; } #ops-ws .prompt input { flex: 1; }
  #ops-ws .ed { display: flex; gap: 10px; min-height: 0; }
  #ops-ws .code { position: relative; flex: 1; min-width: 0; border: 1px solid rgba(27,33,39,0.16); background: #fff; display: flex; height: max(170px, calc(89vh - 292px)); }
  #ops-ws .code.ro { background: #f6f7f8; }
  #ops-ws .gut { width: 30px; flex: none; overflow: hidden; background: #f1f3f4; border-right: 1px solid rgba(27,33,39,0.1); color: #8a939b; font: var(--cfs, 11.5px)/17px var(--mono, monospace); text-align: right; padding: 6px 5px 6px 0; white-space: pre; user-select: none; }
  #ops-ws .gut .s { color: #1b2127; }
  #ops-ws .gut .x { color: #b3261e; font-weight: 600; }
  #ops-ws .cw { position: relative; flex: 1; min-width: 0; overflow: hidden; }
  #ops-ws .cw pre, #ops-ws .cw textarea { position: absolute; inset: 0; margin: 0; padding: 6px 8px; font: var(--cfs, 11.5px)/17px var(--mono, monospace); white-space: pre; overflow: auto; tab-size: 2; letter-spacing: 0; border: 0; }
  #ops-ws .cw pre { color: #1b2127; pointer-events: none; overflow: hidden; }
  #ops-ws .cw textarea { background: transparent; color: transparent; caret-color: #1b2127; resize: none; outline: none; }
  #ops-ws .cw textarea::selection { background: rgba(255,122,26,0.25); color: transparent; }
  #ops-ws .kw { font-weight: 600; color: #1b2127; } #ops-ws .num { color: #8a939b; } #ops-ws .cm { color: #8a939b; font-style: italic; }
  #ops-ws .qf { background: rgba(255,122,26,0.12); border-bottom: 1px solid #ff7a1a; }
  #ops-ws .qlayer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  #ops-ws .qin { position: absolute; height: 17px; display: flex; align-items: stretch; pointer-events: auto; background: #fff3e8; border-bottom: 1px solid #ff7a1a; font: var(--cfs, 11.5px)/17px var(--mono, monospace); box-shadow: 0 0 0 1px rgba(255,122,26,0.25); }
  #ops-ws .qin input { height: 17px; border: 0; padding: 0 2px; background: transparent; font: var(--cfs, 11.5px)/17px var(--mono, monospace); text-align: right; min-width: 3ch; }
  #ops-ws .qin select { height: 17px; border: 0; border-left: 1px solid rgba(255,122,26,0.4); padding: 0 1px; background: transparent; font: 10.5px var(--mono, monospace); color: #69737c; }
  #ops-ws .qin.ro { background: #f3ebe4; box-shadow: none; }
  #ops-ws .qin.ro .n { padding: 0 2px; } #ops-ws .qin.ro .u { padding: 0 3px; color: #69737c; border-left: 1px solid rgba(255,122,26,0.3); }
  #ops-ws .chiprow > button.chip { flex: none; white-space: nowrap; }
  #ops-ws button.chip { font: 11px var(--mono, monospace); letter-spacing: 0; text-transform: none; padding: 3px 8px; background: #fff; color: #1b2127; border: 1px solid rgba(27,33,39,0.18); border-radius: 2px; cursor: pointer; }
  #ops-ws button.chip.on { box-shadow: inset 0 -2px 0 #ff7a1a; border-color: rgba(255,122,26,0.6); }
  #ops-ws button.chip .dim { font-size: 10px; }
  #ops-ws .diag { padding: 4px 8px; border-left: 3px solid #b3261e; background: #fff; margin: 3px 0; cursor: pointer; font-family: var(--mono, monospace); font-size: 11px; }
  #ops-ws .diag.ok { border-left-color: #2e6b3a; cursor: default; }
  #ops-ws .dark { position: absolute; inset: 0; background: #050607; color: #3a4046; display: flex; align-items: center; justify-content: center; font: 11px var(--mono, monospace); letter-spacing: 0.2em; text-transform: uppercase; z-index: 2; }
  #ops-ws .man h1 { font-weight: 300; font-size: 18px; margin: 0 0 2px; letter-spacing: 0.04em; }
  #ops-ws .man .sec { margin: 10px 0; } #ops-ws .man .sec h2 { font-size: 12px; font-weight: 600; margin: 0 0 3px; letter-spacing: 0.04em; }
  #ops-ws .man .body { white-space: pre-wrap; line-height: 1.55; }
  #ops-ws .man pre.draw { white-space: pre; overflow-x: auto; font: 11.5px/1.2 var(--mono, ui-monospace, 'DejaVu Sans Mono', Menlo, Consolas, monospace); letter-spacing: 0; background: #f7f8f9; border: 1px solid rgba(27,33,39,0.1); padding: 8px 10px; tab-size: 8; max-width: 100%; }
  #ops-ws .doc-surface { font-family: var(--font, system-ui, sans-serif); font-size: 16px; line-height: 1.5; }
  #ops-ws .doc-surface * { font-family: var(--font, system-ui, sans-serif) !important; font-size: inherit !important; letter-spacing: normal !important; overflow-wrap: anywhere; }
  #ops-ws .doc-surface h1 { font-size: 24px !important; line-height: 1.2; font-weight: 500; margin: 0 0 8px; }
  #ops-ws .doc-surface h2 { font-size: 20px !important; line-height: 1.25; font-weight: 600; margin: 12px 0 5px; }
  #ops-ws .doc-surface h3 { font-size: 17px !important; line-height: 1.3; }
  #ops-ws .doc-surface h4 { font-size: 16px !important; line-height: 1.3; }
  #ops-ws .doc-surface pre { white-space: pre-wrap !important; overflow-wrap: anywhere; overflow-x: hidden; max-width: 100%; }
  #ops-ws .doc-surface .body { max-width: 80ch; line-height: 1.5; }
  #ops-ws .doc-surface .doc-table { width: 100%; max-width: 100%; table-layout: fixed; margin: 2px 0 8px; }
  #ops-ws .doc-surface .doc-table th { text-transform: none; letter-spacing: normal; font-size: 14px !important; font-weight: 600; padding: 5px 8px 5px 0; }
  #ops-ws .doc-surface .doc-table td { padding: 6px 10px 6px 0; vertical-align: top; border-bottom: 1px solid rgba(27,33,39,0.12); }
  #ops-ws .doc-surface .doc-steps { max-width: 80ch; margin: 4px 0 8px; padding-left: 1.7em; }
  #ops-ws .doc-surface .doc-steps li { padding: 0 0 7px 4px; line-height: 1.5; }
  #ops-ws .doc-surface .row { flex-wrap: wrap; }
  #ops-ws .doc-surface .lst { max-width: 100%; }
  #ops-ws .kv td:first-child { width: 150px; color: #69737c; font-size: 10.5px; letter-spacing: 0.08em; text-transform: uppercase; }
  #ops-ws .dirty { color: #d45f00; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; }
  #ops-ws .edstate { font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; padding: 2px 6px; border: 1px solid #c9ced3; border-radius: 2px; }
  #ops-ws .edstate.st-inst { color: #5d656c; }
  #ops-ws .edstate.st-unsaved { color: #d45f00; border-color: #d45f00; }
  #ops-ws .edstate.st-invalid { color: #b3261e; border-color: #b3261e; }
  #ops-ws .cons { margin: 4px 0 6px; padding: 5px 8px; border-left: 3px solid #9aa2a9; background: #f4f6f7; font-size: 11px; line-height: 1.45; }
  #ops-ws .cons b { font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; font-size: 10px; margin-right: 8px; }
  #ops-ws pre.rec { font-family: var(--mono, monospace); font-size: 11px; white-space: pre-wrap; margin: 0; padding: 6px 8px; background: #fff; border: 1px solid rgba(27,33,39,0.12); }
  #ops-ws .kc { display: inline-block; min-width: 15px; padding: 0 3px; margin-right: 6px; border: 1px solid rgba(27,33,39,0.35); border-bottom-width: 2px; border-radius: 2px; font: 600 9.5px/13px var(--mono, monospace); letter-spacing: 0; text-align: center; text-transform: uppercase; color: #1b2127; background: #fff; vertical-align: 1px; }
  #ops-ws .nav button { display: flex; align-items: baseline; letter-spacing: 0.09em; padding-left: 12px; padding-right: 8px; }
  #ops-ws .nav button .kc { margin-right: 8px; flex: none; }
  #ops-ws button.b .kc { margin: 0 6px 0 -3px; }
  #ops-ws button.b:disabled .kc { border-color: rgba(27,33,39,0.2); color: #8a939b; }
  #ops-ws button.armed, #ops-ws button.b.armed { border-color: #ff7a1a; box-shadow: 0 0 0 2px #ff7a1a; }
  #ops-ws .armed .kc, #ops-ws .kc.armed { background: #ff7a1a; border-color: #d45f00; color: #fff; animation: skarm 0.5s steps(1, end) infinite; }
  @keyframes skarm { 50% { background: #fff; color: #d45f00; } }
  #ops-ws .sk { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 10px; padding: 5px 12px 6px; border-top: 2px solid rgba(27,33,39,0.2); background: #e9ecee; color: #3b444c; font: 500 9.5px/15px var(--mono, monospace); letter-spacing: 0.06em; text-transform: uppercase; }
  #ops-ws .sk .mode { flex: none; padding: 0 8px; min-width: 44px; text-align: center; font: 700 10px/17px var(--mono, monospace); letter-spacing: 0.14em; color: #fff; background: #3b444c; border-radius: 2px; }
  #ops-ws .sk .mode.edit { background: #ff7a1a; color: #1b2127; }
  #ops-ws .sk .k { white-space: nowrap; display: inline-flex; align-items: center; }
  #ops-ws .sk .k .kc { margin-right: 4px; }
  #ops-ws .sk .k.off { color: #9aa2a9; } #ops-ws .sk .k.off .kc { color: #9aa2a9; border-color: rgba(27,33,39,0.15); background: transparent; }
  #ops-ws .sk .k.vk .kc { border-color: rgba(212,95,0,0.55); }
  #ops-ws .sk .sep { width: 1px; align-self: stretch; background: rgba(27,33,39,0.18); }
  #ops-ws .sk .msg { flex-basis: 100%; color: #d45f00; font-weight: 600; letter-spacing: 0.1em; }
  #ops-ws .sk .msg:empty { display: none; }
  #ops-ws .kmap { position: absolute; right: 16px; bottom: 44px; z-index: 5; max-height: calc(100% - 120px); overflow: auto; width: min(560px, calc(100% - 32px)); background: #fbfcfc; border: 1px solid rgba(27,33,39,0.3); box-shadow: 0 10px 30px rgba(0,0,0,0.25); padding: 10px 14px 12px; font: 500 10px/1.5 var(--mono, monospace); letter-spacing: 0.04em; }
  #ops-ws .kmap h4 { margin: 8px 0 3px; font: 600 9.5px var(--mono, monospace); letter-spacing: 0.18em; color: #69737c; text-transform: uppercase; }
  #ops-ws .kmap table td { padding: 1px 10px 1px 0; border: 0; vertical-align: top; }
  #ops-ws .kmap table td:first-child { white-space: nowrap; width: 1%; }
  #ops-ws [data-sec].secon { box-shadow: inset 3px 0 0 #ff7a1a; padding-left: 10px; background: #fffaf5; }
  #ops-ws .code[data-pane]:focus { outline: none; border-color: #ff7a1a; box-shadow: 0 0 0 2px #ff7a1a; }
  #ops-ws button.ref { all: unset; cursor: pointer; color: #b34f00; border-bottom: 1px dotted #d45f00; font: inherit; }
  #ops-ws [data-item] { outline: none; }
  #ops-ws .nav button:focus-visible, #ops-ws button.b:focus-visible, #ops-ws button.chip:focus-visible, #ops-ws button.ref:focus-visible,
  #ops-ws [data-item]:focus-visible, #ops-ws [data-scroll]:focus-visible, #ops-ws textarea[readonly]:focus-visible { outline: 2px solid #ff7a1a !important; outline-offset: -2px; }
  #ops-ws button.ref:focus-visible { outline-offset: 1px; background: rgba(255,122,26,0.12); }
  #ops-ws .nav button:focus-visible { background: #fff3e8; }
  #ops-ws tr[data-item]:focus-visible td { background: #fff3e8; }
  #ops-ws input:focus, #ops-ws select:focus { box-shadow: 0 0 0 1px #ff7a1a; }
  #ops-ws .code:focus-within { border-color: #ff7a1a; box-shadow: 0 0 0 1px #ff7a1a; }
  #ops-ws .code.ro:focus-within { box-shadow: 0 0 0 1px rgba(255,122,26,0.6); }
  #ops-ws .qin:focus-within { box-shadow: 0 0 0 2px #ff7a1a; background: #fff; z-index: 1; }
  #ops-ws .qin input:focus, #ops-ws .qin select:focus { box-shadow: none; background: rgba(255,122,26,0.18); }
  #ops-ws tr .pid { display: none; } #ops-ws tr:focus .pid { display: inline; }
  #ops-ws .cws { display: none; align-items: center; gap: 10px; padding: 3px 16px; font: 600 10.5px var(--font, sans-serif); letter-spacing: 0.1em; border: 0; border-bottom: 1px solid rgba(27,33,39,0.14); text-align: left; width: 100%; }
  #ops-ws .cws.on { display: flex; }
  #ops-ws button.cws { cursor: pointer; }
  #ops-ws .cws .n { margin-left: auto; font: 500 10px var(--mono, monospace); letter-spacing: 0.04em; opacity: 0.85; }
  #ops-ws .cw-emergency { background: #d93a2b; color: #fff; } #ops-ws .cw-warning { background: #f08c00; color: #1b2127; } #ops-ws .cw-caution { background: #f2cf1d; color: #1b2127; }
  #ops-ws .cws.flash { animation: cwblink 1s steps(1, end) infinite; }
  @keyframes cwblink { 50% { background: #fff; color: #1b2127; } }
  #ops-ws .cwlamp { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
  #ops-ws .cwlamp.flash { animation: cwlamp 1s steps(1, end) infinite; }
  @keyframes cwlamp { 50% { opacity: 0.15; } }
  `;

  // ------------------------------------------------------------ workspace state
  const ui = { open: null, view: null, root: null, main: null, nav: null, openedAt: 0, lastRefresh: 0, buffers: new Map(), sel: {}, termLog: new Map(), hist: new Map(), wasDark: false, armed: null, armT: 0, kmap: null, skSig: null, msg: '', msgT: 0 };
  OPS.ui = {
    open: (id) => openConsole(id),
    close: () => closeConsole(),
    current: () => ui.open,
    view: () => ui.view,
    setView: (v) => { if (ui.open) switchView(v); },
    mode: () => (ui.open ? (editMode() ? 'EDIT' : 'CMD') : null),
    softKeys: () => (ui.open ? softKeys().map((x) => ({ k: x.k, label: x.label, on: x.on, arm: !!x.arm })) : []),
    armed: () => (ui.armed ? ui.armed.k : null),
    terminals: () => [...TS.values()].map(({ t }) => ({ id: t.id, role: t.role, label: t.label, area: t.area, room: t.room, pos: t.pos, normal: t.normal, stand: t.stand, look: t.look, screen: t.screen, alive: OPS.term.alive(t.id), placed: !!t.pos })),
    buffers: () => Object.fromEntries(ui.buffers),
    placeDebug: () => placeDbg,
  };

  const VIEWS = {
    ops: [['overview', 'Subsystems'], ['work', 'Work'], ['runs', 'Execution'], ['diag', 'Diagnostics'], ['contacts', 'Contact windows'], ['docindex', 'Documentation index'], ['programs', 'Programs'], ['records', 'Records'], ['cw', 'Caution & warning'], ['controls', 'Controls']],
    prog: [['editor', 'Programs'], ['work', 'Work'], ['runs', 'Traces'], ['readings', 'Readings'], ['diag', 'Diagnostics'], ['inspect', 'Inspect'], ['controls', 'Controls']],
    doc: [['search', 'Search'], ['manuals', 'Manuals held'], ['errors', 'Error catalogue']],
    stores: [['stock', 'Stock catalogue'], ['records', 'Notices']],
    info: [['records', 'Records'], ['notices', 'Notices & schedules'], ['controls', 'Controls']],
    panel: [['panel', 'Local panel']],
  };
  VIEWS.altops = VIEWS.ops;

  function buildRoot() {
    if (ui.root) return;
    const st = document.createElement('style');
    st.id = 'ops-ui-css';
    st.textContent = CSS;
    document.head.appendChild(st);
    ui.root = el('div', { id: 'ops-ws', class: 'ops-console', 'data-ops-console': '', tabindex: '-1', role: 'dialog', 'aria-label': 'Console workspace' });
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
    ui.view = ui.sel[id].view || VIEWS[t.role][0][0];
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
      el('div', { class: 'st' }, el('div', { class: 'row2' }, clk, el('span', { class: 'esc' }, el('b', null, 'Esc'), el('span', { class: 'lv' }, 'Leave console'))), conn)));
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
    ui.root.appendChild(el('div', { class: 'bd' }, nav, main));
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
  function renderView(full) {
    const t = OPS.term.get(ui.open);
    if (ui.main) ui.main.classList.toggle('doc-surface', !!t && (t.role === 'doc' || ui.view === 'docindex'));
    header();
    const fn = RENDER[ui.view];
    if (!fn) { ui.main.innerHTML = ''; ui.main.appendChild(el('div', { class: 'unavail' }, 'View unavailable')); return; }
    try { fn(ui.main, t, full); } catch (e) { H.error('ops-ui view ' + ui.view, e); ui.main.innerHTML = ''; ui.main.appendChild(el('div', { class: 'unavail' }, 'Display fault · ' + e.message)); }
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
          read('equip.observe', ['thermal.loop_b', 'flow', { terminal: id }]),
          read('equip.observe', ['thermal.loop_b', 'outlet_temperature', { terminal: id }]),
          read('equip.observe', ['thermal.controller_b', 'link_status', { terminal: id }]),
          read('op.list', []), read('robots.jobs', []), readSnapshot('robots.list', []), read('events.history', [{ limit: 200 }]),
          id === 'term.robotics.prog' ? read('prog.get', ['replace_service_link']) : Promise.resolve(null),
        ]).then(async ([active, history, runs, flow, outlet, controllerPath, operations, robotJobs, robotSnapshot, events, serviceProcedure]) => {
          const robots = robotSnapshot && robotSnapshot.value;
          const runList = Array.isArray(runs) ? runs : [];
          const opList = Array.isArray(operations) ? operations : [];
          const eventList = Array.isArray(events) ? events : [];
          const runIds = new Set(runList.map((r) => r.id));
          const scopedOps = opList.filter((op) => op && op.origin && runIds.has(op.origin.run)).sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 30);
          const eventIds = new Set([...runList.filter((r) => r.status === 'running' || r.status === 'waiting').map((r) => r.origin && r.origin.event), ...scopedOps.map((op) => op.origin && op.origin.event)].filter(Boolean));
          const relatedEvents = eventList.filter((e) => eventIds.has(e.id));
          const workControls = id === 'term.robotics.prog' ? ['comms.receiver_b.repair_button', 'comms.receiver_b.repair_backup_button'] : [];
          const controlIds = [...new Set([...workControls, ...relatedEvents.map((e) => e.origin && e.origin.control).filter(Boolean)])].slice(0, 20);
          const controlRows = await Promise.all(controlIds.map((controlId) => read('controls.record', [controlId])));
          const controlRecords = Object.fromEntries(controlIds.map((controlId, i) => [controlId, controlRows[i]]).filter(([, row]) => !!row));
          const bindingIds = id === 'term.robotics.prog' ? ['bind.receiver_b_repair_button', 'bind.receiver_b2_repair_button'] : [];
          const bindingRows = await Promise.all(bindingIds.map((bindingId) => read('prog.get', [bindingId])));
          const bindingPrograms = Object.fromEntries(bindingIds.map((bindingId, i) => [bindingId, bindingRows[i]]).filter(([, program]) => !!program));
          overviewCache.set(id, {
            active: Array.isArray(active) ? active : null,
            history: Array.isArray(history) ? history : null,
            runs: runList,
            operations: opList,
            robotJobs: Array.isArray(robotJobs) ? robotJobs : null,
            robots: Array.isArray(robots) ? robots : null,
            events: eventList,
            controlRecords,
            bindingPrograms,
            serviceProcedure,
            sampledAt: robotSnapshot && robotSnapshot.sampledAt,
            sampleSource: 'robots.list · simulation worker',
            loop: { flow: flow && flow.reachable ? flow.sample : null, outlet_temperature: outlet && outlet.reachable ? outlet.sample : null },
            loopReachable: !!(flow && flow.reachable && outlet && outlet.reachable),
            controllerPath: controllerPath && controllerPath.reachable ? controllerPath.sample : null,
            controllerPathReachable: !!(controllerPath && controllerPath.reachable),
            at: performance.now(),
          });
        }).finally(() => {
          overviewPending.delete(id);
          if (ui.open === id && ['overview', 'work', 'runs'].includes(ui.view) && ui.main && ui.main.isConnected) renderView(true);
        });
      }
      return cached;
    }
    const loopDev = OPS.equip.get('thermal.loop_b');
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
    const bindingIds = id === 'term.robotics.prog' ? ['bind.receiver_b_repair_button', 'bind.receiver_b2_repair_button'] : [];
    const bindingPrograms = Object.fromEntries(bindingIds.map((bindingId) => [bindingId, OPS.prog && OPS.prog.get ? safe(() => OPS.prog.get(bindingId), null) : null]).filter(([, program]) => !!program));
    return {
      active: OPS.cw && OPS.cw.active ? safe(() => OPS.cw.active(), []) || [] : [],
      history: OPS.cw && OPS.cw.history ? safe(() => OPS.cw.history(30), []) || [] : [],
      runs, operations,
      robotJobs: OPS.robots && OPS.robots.jobs ? safe(() => OPS.robots.jobs(), []) || [] : [],
      robots: OPS.robots && OPS.robots.list ? safe(() => OPS.robots.list(), []) || [] : [],
      events, controlRecords, bindingPrograms, serviceProcedure: id === 'term.robotics.prog' && OPS.prog && OPS.prog.get ? safe(() => OPS.prog.get('replace_service_link'), null) : null, sampledAt: OPS.clock.t, sampleSource: 'robots.list · main simulation',
      loop: loopDev ? {
        flow: readField(id, loopDev, 'flow').s,
        outlet_temperature: readField(id, loopDev, 'outlet_temperature').s,
      } : {},
      loopReachable: !!loopDev && reachable(t.node, loopDev.id),
      controllerPath: OPS.equip.get('thermal.controller_b') ? readField(id, OPS.equip.get('thermal.controller_b'), 'link_status').s : null,
      controllerPathReachable: !!OPS.equip.get('thermal.controller_b') && reachable(t.node, 'thermal.controller_b'),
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
    if (reveal && e !== ui.main && e.scrollIntoView) safe(() => e.scrollIntoView({ block: 'nearest' }));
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
  function switchView(k, opts) {
    const t = OPS.term.get(ui.open);
    if (!t || !(VIEWS[t.role] || []).some((v) => v[0] === k)) return false;
    stashEditor();
    ui.view = k;
    S(ui.open).view = k;
    renderShell();
    if (!(opts && opts.detail && focusDetail())) focusDefault(true);
    return true;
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
  // Note: Backspace: from a detail pane back to its list, else back along followed references.
  function goBack() {
    const a = document.activeElement;
    const pane = a && a.closest && a.closest('[data-detail]');
    if (pane && ui.main.contains(pane)) {
      const e = listEntry(pane.parentElement) || listEntry(ui.main);
      if (e) { focusEl(e); return true; }
    }
    const sel = S(ui.open);
    const h = sel.hist && sel.hist.pop();
    if (h) { Object.assign(sel, { q: h.q, open: h.open, man: h.man }); switchView(h.view, { detail: true }); return true; }
    return false;
  }
  // Note: manual references and error codes inside documentation are followed at this documentation terminal (search), never opened inline elsewhere.
  function followRef(ref) {
    const sel = S(ui.open);
    sel.hist = sel.hist || [];
    sel.hist.push({ view: ui.view, q: sel.q, open: sel.open, man: sel.man });
    if (sel.hist.length > 20) sel.hist.shift();
    sel.q = ref; sel.open = null;
    switchView('search', { detail: true });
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
  const ROLEKEYS = { prog: [['e', 'editor', 'EDITOR'], ['t', 'runs', 'TRACES'], ['g', 'readings', 'READINGS'], ['d', 'diag', 'DIAG'], ['i', 'inspect', 'INSPECT']], ops: [['k', 'cw', 'C&W'], ['t', 'runs', 'EXECUTION'], ['d', 'diag', 'DIAG'], ['p', 'programs', 'PROGRAMS']] };
  ROLEKEYS.altops = ROLEKEYS.ops;
  function softKeys() {
    const t = OPS.term.get(ui.open);
    if (!t || !ui.main) return [];
    const out = [], seen = new Set();
    const add = (x) => { if (x && !seen.has(x.k)) { seen.add(x.k); out.push(x); } };
    for (const b of ui.main.querySelectorAll('[data-sk]')) if (visible(b)) add({ k: b.dataset.sk, label: b.dataset.sl || b.textContent.trim(), el: b, on: !b.disabled, arm: b.hasAttribute('data-arm') });
    for (const x of VKEYS[ui.view] ? VKEYS[ui.view](t) : []) add(x);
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
    const back = !edit && !!((ui.main && ui.main.querySelector('[data-detail]')) || (S(ui.open).hist || []).length);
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
    box.appendChild(tbl([[['↑', '↓', 'PgUp', 'PgDn', 'Home', 'End'], 'move in the list or scroll the pane'], [['←', '→', '[', ']'], 'previous / next item (section inside a document)'], ['⏎', 'open the selected row · edit the draft'], ['⌫', 'back to the list, then back along followed references'], [['Tab', '⇧Tab'], 'next / previous area'], ['/', 'search or lookup field (EDIT mode)'], ['?', 'this key map'], ['Esc', 'leave the console']]));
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
  function sectionTitle(txt, extra) { return el('h3', null, txt, extra || null); }
  function unavailable(main, what) { main.innerHTML = ''; main.appendChild(el('div', { class: 'unavail' }, what)); }

  // -- Ops: subsystem overview from telemetry
  RENDER.overview = (main, t, full) => {
    if (!full && busy()) return;
    const sel = S(t.id);
    sel.open = sel.open || {};
    const keep = main.scrollTop;
    main.innerHTML = '';
    const data = overviewData(t);
    const faults = data && Array.isArray(data.active) ? data.active.slice() : [];
    const severity = { emergency: 3, warning: 2, caution: 1 };
    faults.sort((a, b) => (severity[b.cls] || 0) - (severity[a.cls] || 0) || b.t - a.t);
    main.appendChild(sectionTitle('Active faults'));
    if (!data) main.appendChild(el('div', { class: 'card dim' }, 'Reading current C&W and work state from the simulation.'));
    else if (!Array.isArray(data.active)) main.appendChild(el('div', { class: 'card dim' }, 'Current C&W state is unavailable from the simulation.'));
    else if (!faults.length) main.appendChild(el('div', { class: 'card dim' }, 'No unresolved C&W conditions are reported.'));
    else {
      const selected = faults.find((a) => a.id === sel.fault) || faults[0];
      sel.fault = selected.id;
      const list = el('div', { class: 'lst', style: 'max-height: 32vh; overflow: auto; margin-bottom: 8px', 'data-list': '', 'data-region': '' });
      for (const a of faults) {
        const active = a.id === selected.id;
        list.appendChild(el('div', { class: 'it' + (active ? ' on' : ''), role: 'button', tabindex: '0', 'aria-pressed': active ? 'true' : 'false', 'data-item': '', 'data-k': 'fault:' + a.id,
          onclick: () => { S(t.id).fault = a.id; RENDER.overview(main, t, true); },
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S(t.id).fault = a.id; RENDER.overview(main, t, true); } } },
          el('div', { class: 'mono' }, `${(CW_CLS[a.cls] || String(a.cls || 'FAULT').toUpperCase())} · ${a.title || a.code || a.id}`, el('span', { class: 'tag' }, a.acked ? 'ACKNOWLEDGED · ANNUNCIATED' : 'UNACKNOWLEDGED · ANNUNCIATED')),
          el('div', { class: 'dim mono', style: 'font-size:10.5px' }, `${a.where || 'Location not reported'} · ${fmtT(a.t)}`)));
      }
      main.appendChild(list);
      main.appendChild(el('div', { class: 'card', style: 'border-left: 4px solid #c28a00; margin-bottom: 12px' },
        el('div', { class: 'mono', style: 'font-weight:700; color:#8b6100' }, `${CW_CLS[selected.cls] || String(selected.cls || 'FAULT').toUpperCase()} · ${selected.acked ? 'ACKNOWLEDGED' : 'UNACKNOWLEDGED'} · ANNUNCIATION ACTIVE`),
        el('div', { style: 'margin-top:6px' }, selected.title || selected.code || selected.id),
        el('div', { class: 'dim mono', style: 'margin-top:4px' }, selected.cond ? 'CURRENT CONDITION PRESENT' : 'NO CONTINUOUS CONDITION REPORTED'),
        el('div', { class: 'dim mono', style: 'margin-top:4px' }, `${selected.where || 'Location not reported'} · SOURCE ${selected.src || 'Unknown'} · OBSERVED ${fmtT(selected.t)}`)));
    }
    main.appendChild(sectionTitle('Loop B · independent measurements'));
    if (!data) main.appendChild(el('div', { class: 'card dim' }, 'Reading loop sensors from the simulation.'));
    else if (!data.loopReachable) main.appendChild(el('div', { class: 'card dim' }, 'No current path from this console to the loop sensors.'));
    else {
      const tbl = el('table');
      tbl.appendChild(el('tr', null, el('th', null, 'Equipment · field'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Observed'), el('th', null, 'Age'), el('th', null, 'Quality')));
      for (const field of ['flow', 'outlet_temperature']) {
        const sample = data.loop && data.loop[field];
        tbl.appendChild(el('tr', null,
          el('td', { class: 'v' }, 'thermal.loop_b.' + field),
          el('td', { class: 'v' }, sample ? fmtVal(sample.v) : '—'),
          el('td', { class: 'v dim' }, sample ? sample.src || '—' : '—'),
          el('td', { class: 'v' }, sample ? fmtT(sample.t) : '—'),
          el('td', { class: 'v' }, sample ? fmtAge(OPS.age(sample)) : '—'),
          el('td', { class: 'v ' + qualClass(sample ? sample.quality : 'none') }, sample ? sample.quality : 'none')));
      }
      main.appendChild(el('div', { class: 'card' }, tbl));
    }
    main.appendChild(sectionTitle('Recent C&W history'));
    if (!data || !Array.isArray(data.history)) main.appendChild(el('div', { class: 'card dim' }, 'C&W history is unavailable from the simulation.'));
    else if (!data.history.length) main.appendChild(el('div', { class: 'card dim' }, 'No recent C&W history is recorded.'));
    else {
      const activeById = new Map((Array.isArray(data.active) ? data.active : []).map((a) => [a.id, a]));
      const latestById = new Map();
      for (const h of data.history) if (h.id) latestById.set(h.id, h);
      const tbl = el('table', { 'data-list': '', 'data-region': '' });
      tbl.appendChild(el('tr', null, el('th', null, 'Event'), el('th', null, 'Time · source'), el('th', null, 'Current status')));
      for (const h of data.history.slice(-12).reverse()) {
        const current = activeById.get(h.id);
        const latest = latestById.get(h.id);
        const status = current
          ? `ACTIVE ANNUNCIATION · ${current.acked ? 'ACKNOWLEDGED' : 'UNACKNOWLEDGED'} · ${current.cond ? 'CONDITION PRESENT' : 'NO CONTINUOUS CONDITION'}`
          : latest && latest.what === 'clear' ? 'CLEARED' : 'NOT ACTIVE';
        tbl.appendChild(el('tr', { 'data-event-id': h.id || '' },
          el('td', { class: 'v' }, `${String(h.what || 'event').toUpperCase()} · ${h.title || h.code || h.id || 'C&W event'}`),
          el('td', { class: 'v dim' }, `${fmtT(h.t)} · SOURCE ${h.src || (current && current.src) || h.terminal || 'Not recorded'}`),
          el('td', { class: 'v' }, status)));
      }
      main.appendChild(el('div', { class: 'card' }, tbl));
    }
    const allWork = data ? workRowsFor(t, data) : null;
    const currentWork = Array.isArray(allWork) ? allWork.filter((r) => !['completed', 'failed'].includes(r.state)) : [];
    main.appendChild(sectionTitle('Current work'));
    if (!data || !Array.isArray(data.runs)) main.appendChild(el('div', { class: 'card dim' }, 'Reading current procedure and work-order state from the simulation.'));
    else if (!currentWork.length) main.appendChild(el('div', { class: 'card dim' }, 'No procedures are running or waiting.'));
    else {
      main.appendChild(workRowsTable(currentWork, t, () => RENDER.overview(main, t, true)));
      const selected = workDetailFor(t, data, S(t.id).work || workKey(currentWork[0]));
      if (selected) main.appendChild(workDetailCard(selected, t));
    }
    const pw = OPS.power && OPS.power.summary ? safe(() => OPS.power.summary(), null) : null;
    if (pw) {
      main.appendChild(sectionTitle('Power bus summary'));
      main.appendChild(el('div', { class: 'card mono' }, `MODE ${pw.mode || '—'}   PV ${fmtVal(pw.pvMW)} MW   LOAD ${fmtVal(pw.loadMW)} MW   BATTERY ${fmtVal(pw.batteryMW)} MW   FUEL CELL ${fmtVal(pw.fuelCellMW)} MW   SOC ${fmtVal(pw.socPct)} %`));
    }
    main.appendChild(sectionTitle('Subsystems · measurements by source'));
    const bySub = new Map();
    // Note: physical controls have their own records (Controls view); the overview lists plant telemetry.
    for (const d of OPS.equip.list()) { if (d.control) continue; const k = d.subsystem || 'other'; if (!bySub.has(k)) bySub.set(k, []); bySub.get(k).push(d); }
    if (!bySub.size) { main.appendChild(el('div', { class: 'card dim' }, 'No equipment registrations reachable from this console.')); return; }
    const tbl = el('table', { 'data-list': '', 'data-region': '' });
    tbl.appendChild(el('tr', null, el('th', null, 'Equipment · field'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Age'), el('th', null, 'Quality')));
    for (const [sub, devs] of [...bySub].sort((a, b) => a[0].localeCompare(b[0]))) {
      let nReach = 0, nBad = 0;
      const rows = [];
      for (const d of devs) {
        const obs = membersOf(d, ['obs']);
        let reachD = false;
        for (const m of obs) {
          const { s, reach } = readField(t.id, d, m.name);
          reachD = reachD || reach;
          if (!s || s.quality !== 'good') nBad++;
          if (sel.open[sub]) rows.push(el('tr', null, el('td', { class: 'v' }, d.id + '.' + m.name), el('td', { class: 'v' }, s ? fmtVal(s.v) : '—'), el('td', { class: 'v dim' }, s ? s.src || '—' : '—'), el('td', { class: 'v' }, s ? fmtAge(OPS.age(s)) : '—'), el('td', { class: 'v ' + qualClass(s ? s.quality : 'none') }, s ? s.quality : 'none')));
        }
        if (reachD || !obs.length) nReach++;
      }
      tbl.appendChild(el('tr', { style: 'cursor:pointer', 'data-item': '', 'data-k': 'sub:' + sub, tabindex: '-1', 'aria-expanded': sel.open[sub] ? 'true' : 'false', onclick: () => { sel.open[sub] = !sel.open[sub]; RENDER.overview(main, t, true); } },
        el('td', { colspan: '5', style: 'padding-top:6px' }, el('b', { style: 'font-weight:500; letter-spacing:0.1em; text-transform:uppercase; font-size:10.5px' }, (sel.open[sub] ? '▾ ' : '▸ ') + sub),
          el('span', { class: 'dim mono', style: 'margin-left:12px' }, `${devs.length} units · ${nReach} responding`), nBad ? el('span', { class: 'mono q-stale', style: 'margin-left:12px' }, `${nBad} readings not current`) : null)));
      for (const r of rows) tbl.appendChild(r);
    }
    main.appendChild(el('div', { class: 'card' }, tbl));
    main.scrollTop = keep;
  };

  // Note: shared read-only Work rows: event → installed binding → caller run → entry operation → robot observation.
  function workRowsFor(t, data) {
    if (!data || !Array.isArray(data.runs)) return null;
    const runs = data.runs, operations = Array.isArray(data.operations) ? data.operations : [];
    const jobs = Array.isArray(data.robotJobs) ? data.robotJobs : [], robots = Array.isArray(data.robots) ? data.robots : [];
    const events = Array.isArray(data.events) ? data.events : [];
    const runById = new Map(runs.map((r) => [r.id, r])), eventById = new Map(events.map((e) => [e.id, e]));
    const jobById = new Map(jobs.map((j) => [j.id, j])), robotById = new Map(robots.map((r) => [r.id, r]));
    const sampledAt = Number.isFinite(data.sampledAt) ? data.sampledAt : null;
    const targetNames = { 'comms.service_connection_b': 'Loop B main-link', 'comms.service_connection_b2': 'Loop B backup-link' };
    const workName = (op, run) => {
      const target = op && op.args && op.args.target || run && run.args && run.args.slot && run.args.slot.ref;
      if (op && op.member === 'replace_module' && target) return `Replace ${targetNames[target] || target} module`;
      if (op && op.kind === 'FABRICATE') return 'Fabrication work';
      if (op && op.kind === 'RECEIVE') return 'Contact reception';
      if (op && op.kind === 'COPY_RECORD') return 'Record copy';
      return (run && run.name) || (op && (op.member || op.kind)) || 'Work request';
    };
    const rows = [], representedRuns = new Set();
    const makeRow = (op, caller, event, job) => {
      const origin = (op && op.origin) || (caller && caller.origin) || {};
      const robot = job && robotById.get(job.robot) || null;
      const controlId = event && event.origin && event.origin.control || origin.control || null;
      const bindingId = origin.binding || caller && caller.origin && caller.origin.binding || null;
      const record = controlId && data.controlRecords ? data.controlRecords[controlId] : null;
      const binding = record && Array.isArray(record.bindings) ? record.bindings.find((b) => b.id === bindingId) : null;
      const opStatus = op && op.status || null;
      const failed = !!(op && (op.status === 'failed' || op.status === 'rejected'));
      const completed = !!(op && op.status === 'done');
      const blocked = !!(job && job.blocked || robot && robot.move && robot.move.blocked);
      let state = 'unknown';
      if (failed) state = 'failed';
      else if (completed) state = 'completed';
      else if (blocked) state = 'blocked';
      else if (!op && event && event.status === 'delivered' && caller) state = 'requesting';
      else if (job && (job.phase === 'queued' || opStatus === 'accepted')) state = 'queued';
      else if (job && (opStatus === 'running' || opStatus === 'accepted')) state = 'working';
      else if (op && opStatus === 'running') state = 'unknown';
      const createdAt = op && Number.isFinite(op.created) ? op.created : event && Number.isFinite(event.t) ? event.t : caller && caller.started;
      const updatedAt = op && Number.isFinite(op.updated) ? op.updated : event && Number.isFinite(event.t) ? event.t : createdAt;
      const elapsedEnd = completed || failed ? updatedAt : sampledAt;
      const eventBinding = event && Array.isArray(event.delivered) ? event.delivered.find((d) => d.sub === bindingId || d.program === bindingId) : null;
      const locationQuality = 'none';
      const targetId = op && op.args && op.args.target || caller && caller.args && caller.args.slot && caller.args.slot.ref || null;
      const stockId = op && op.args && op.args.replacement || caller && caller.args && caller.args.spare && caller.args.spare.ref || null;
      const phaseLabel = job ? (blocked ? 'blocked' : job.phase || 'unknown') : state === 'requesting' ? 'awaiting work order' : caller && caller.status || 'unknown';
      const error = op && op.error || null;
      const resultRefs = op ? [op.id].concat(error && error.diag ? [error.diag] : []) : event ? [event.id] : [];
      return {
        operationId: op && op.id || null,
        eventId: event && event.id || origin.event || null,
        runId: caller && caller.id || origin.run || null,
        programId: caller && caller.program || origin.program || null,
        revision: caller && caller.rev !== undefined ? caller.rev : origin.rev || null,
        controlId,
        bindingId,
        bindingRevision: binding && binding.rev !== undefined ? binding.rev : eventBinding && eventBinding.rev !== undefined ? eventBinding.rev : caller && caller.origin && caller.origin.rev || null,
        operationProgramRevision: op && op.origin && op.origin.rev || null,
        robotRunId: job && job.run || null,
        label: workName(op, caller),
        targetId,
        stockId,
        robotId: job && job.robot || null,
        robotLabel: robot && robot.label || job && job.robot || null,
        robotState: robot && robot.state || null,
        locationLabel: robot && robot.location || null,
        phaseLabel,
        state,
        statusLabel: state === 'requesting' ? 'Request accepted' : state.toUpperCase(),
        operationStatus: opStatus || null,
        eventStatus: event && event.status || null,
        callerStatus: caller && caller.status || null,
        callerStep: caller && caller.step !== undefined ? caller.step : null,
        callerTimeoutSeconds: caller && caller.wait && Number.isFinite(caller.wait.timeout) ? caller.wait.timeout : null,
        createdAt: Number.isFinite(createdAt) ? createdAt : null,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : null,
        elapsedSeconds: Number.isFinite(elapsedEnd) && Number.isFinite(createdAt) ? Math.max(0, elapsedEnd - createdAt) : null,
        sampledAt: job && robot ? sampledAt : null,
        sampleQuality: locationQuality,
        sampleSource: data.sampleSource || 'robots.list · snapshot source unknown',
        estimatedRemainingSeconds: null,
        result: op && op.result || null,
        errorCode: error && error.code || null,
        errorDetail: error && error.detail || null,
        resultRefs,
        controlLabel: record && record.label || controlId,
        controlRecord: record,
        controlLocation: controlId && OPS.consoles && OPS.consoles.controlRecord ? (safe(() => OPS.consoles.controlRecord(controlId), null) || {}).where || null : null,
        eventName: event && event.event || null,
        eventBindingStatus: eventBinding ? eventBinding.error || 'delivered' : null,
      };
    };
    const entryOps = operations.filter((op) => {
      if (!op || !op.origin || !runById.has(op.origin.run)) return false;
      const job = jobById.get(op.id);
      return !!(job || op.keep);
    });
    for (const op of entryOps) {
      const caller = runById.get(op.origin.run);
      const event = eventById.get(op.origin.event || caller && caller.origin && caller.origin.event) || null;
      const job = jobById.get(op.id) || null;
      const row = makeRow(op, caller, event, job);
      rows.push(row);
      if (caller) representedRuns.add(caller.id);
      if (job && job.run) representedRuns.add(job.run);
    }
    for (const run of runs) {
      if (representedRuns.has(run.id) || !(run.status === 'running' || run.status === 'waiting')) continue;
      const event = run.origin && run.origin.event ? eventById.get(run.origin.event) : null;
      if (event && event.origin && event.origin.control) {
        const delivered = (event.delivered || []).some((d) => !d.error && (d.result === run.id || d.program === run.program || d.sub === run.origin.binding));
        if (event.status === 'delivered' && delivered) {
          rows.push(makeRow(null, run, event, null));
          representedRuns.add(run.id);
          continue;
        }
      }
      rows.push(makeRow(null, run, event, null));
      representedRuns.add(run.id);
    }
    if (t.role === 'prog') {
      const P = prog();
      const held = P ? new Set((safe(() => P.list(t.id), []) || []).map((p) => p.id)) : null;
      if (held) return rows.filter((r) => held.has(r.programId) || r.controlRecord && (r.controlRecord.programmingTerminals || []).includes(t.id));
    }
    const rank = (r) => r.state === 'failed' || r.state === 'blocked' ? 0 : ['requesting', 'queued', 'working', 'unknown'].includes(r.state) ? 1 : 2;
    return rows.sort((a, b) => rank(a) - rank(b) || (b.createdAt || 0) - (a.createdAt || 0)).filter((r, i, all) => rank(r) < 2 || i < all.findIndex((x) => rank(x) === 2) + 10);
  }
  function workKey(row) { return row && (row.operationId || row.eventId || row.runId) || null; }
  function workDetailFor(t, data, id) {
    const rows = workRowsFor(t, data) || [];
    return rows.find((row) => row.operationId === id || row.eventId === id || workKey(row) === id) || null;
  }
  function workRows(terminalId) {
    const t = OPS.term.get(terminalId);
    return t ? workRowsFor(t, overviewData(t)) : null;
  }
  function workDetail(terminalId, operationId) {
    const t = OPS.term.get(terminalId);
    return t ? workDetailFor(t, overviewData(t), operationId) : null;
  }
  OPS.ui.workRows = workRows;
  OPS.ui.workDetail = workDetail;
  function workRowsTable(rows, t, rerender) {
    const tbl = el('table', { 'data-list': '', 'data-region': '' });
    tbl.appendChild(el('tr', null, el('th', null, 'Work'), el('th', null, 'Status'), el('th', null, 'Target / spare'), el('th', null, 'Robot / location'), el('th', null, 'Started')));
    for (const row of rows) {
      const key = workKey(row), selected = S(t.id).work === key;
      tbl.appendChild(el('tr', { class: selected ? 'on' : '', 'data-item': '', 'data-k': 'work:' + key, tabindex: '-1', style: 'cursor:pointer', 'aria-selected': selected ? 'true' : 'false', onclick: () => { S(t.id).work = key; rerender(); } },
        el('td', { class: 'v' }, row.label),
        el('td', { class: 'v' }, `${row.statusLabel}${row.operationStatus ? ' · operation ' + row.operationStatus : ''}${row.phaseLabel ? ' · ' + row.phaseLabel : ''}`),
        el('td', { class: 'v dim' }, [row.targetId, row.stockId].filter(Boolean).join(' / ') || '—'),
        el('td', { class: 'v dim' }, [row.robotLabel, row.locationLabel].filter(Boolean).join(' · ') || 'Unknown'),
        el('td', { class: 'v' }, fmtT(row.createdAt))));
    }
    return el('div', { class: 'card' }, tbl);
  }
  function workDetailCard(row, t) {
    const card = el('div', { class: 'card', 'data-work-detail': row.operationId || row.eventId || row.runId });
    const addField = (name, value) => card.appendChild(el('div', { style: 'margin:3px 0' }, el('b', { style: 'display:inline-block; width:128px' }, name), value || 'Unknown'));
    card.appendChild(el('h4', { style: 'margin:0 0 6px' }, row.label));
    if (row.operationId) addField('Work order', row.operationId);
    addField('Status', `${row.statusLabel}${row.operationStatus ? ' · operation ' + row.operationStatus : ''}${row.phaseLabel ? ' · phase ' + row.phaseLabel : ''}`);
    addField('Target / spare', [row.targetId, row.stockId].filter(Boolean).join(' / ') || 'Unknown');
    addField('Robot / location', row.robotId ? `${row.robotLabel} (${row.robotId}) · ${row.locationLabel || 'Unknown'} · state ${row.robotState || 'Unknown'}` : 'Unknown · no robot allocation reported');
    if (row.robotId) addField('Observation', `source ${row.sampleSource || 'snapshot source unknown'} · subject ${row.robotId} · ${row.sampledAt === null ? 'time unknown' : fmtT(row.sampledAt)} · quality ${row.sampleQuality}`);
    addField('Started / elapsed', `${fmtT(row.createdAt)} · ${row.elapsedSeconds === null ? 'elapsed unavailable' : fmtDur(row.elapsedSeconds)}`);
    addField('Estimate', Number.isFinite(row.estimatedRemainingSeconds) ? fmtDur(row.estimatedRemainingSeconds) : 'Completion time unavailable');
    addField('Caller', row.runId ? `${row.programId || 'program unknown'} r${row.revision === null ? '?' : row.revision} · ${row.runId} · ${String(row.callerStatus || 'unknown').toUpperCase()}${row.callerStep !== null ? ' · step ' + String(row.callerStep).padStart(3, '0') : ''}${row.callerTimeoutSeconds === null ? '' : ' · timeout ' + fmtDur(row.callerTimeoutSeconds)}` : 'No caller run reported');
    const resultText = row.errorCode ? `${row.errorCode} · ${row.errorDetail || 'failure detail unavailable'}` : row.result ? (typeof row.result === 'string' ? row.result : safe(() => JSON.stringify(row.result), 'Recorded result')) : row.state === 'completed' ? 'Completed · no result detail recorded' : 'No result reported yet';
    addField('Result / cause', resultText);
    const bindingText = row.bindingId ? `${row.bindingId}${row.bindingRevision === null ? '' : ' r' + row.bindingRevision}` : 'No installed binding reported';
    const procedureText = row.programId ? `${row.programId}${row.revision === null ? '' : ' r' + row.revision}` : 'No procedure reported';
    addField('Origin', `${row.eventName || 'event unknown'} · ${row.eventId || 'event ID unknown'} · ${row.controlId || 'control unknown'} · ${bindingText} · ${procedureText}`);
    if (row.controlId) {
      const panelControl = OPS.panelControls && typeof OPS.panelControls.record === 'function' ? safe(() => OPS.panelControls.record(row.controlId), null) : null;
      const anchor = panelControl && panelControl.anchor && OPS.term ? safe(() => OPS.term.get(panelControl.anchor), null) : null;
      const startCue = panelControl && panelControl.legend || row.controlLabel || row.controlId;
      const panelLocation = [panelControl && panelControl.stationLabel, anchor && anchor.label ? `beside ${anchor.label}` : null].filter(Boolean).join(' · ');
      const startLabel = `${startCue}${panelLocation ? ' — ' + panelLocation : ''} · ${row.controlId} · ${row.eventName || 'event'} · ${row.eventId || 'event ID unknown'}`;
      card.appendChild(el('div', { style: 'margin-top:8px' }, el('b', null, 'Start control: '), startLabel));
      const localRec = OPS.consoles && OPS.consoles.controlRecord ? safe(() => OPS.consoles.controlRecord(row.controlId), null) : null;
      const where = row.controlLocation || localRec && localRec.where || (localRec && localRec.progTerms || []).map(termWhere).join(' · ') || 'Location unavailable';
      const controlLink = el('button', { class: 'b', style: 'margin:5px 5px 0 0', onclick: () => { S(t.id).ctl = row.controlId; switchView('controls'); } }, `Control record · location: ${where}`);
      card.appendChild(controlLink);
      const list = prog() ? safe(() => prog().list(t.id), []) || [] : [];
      if (t.role === 'prog' && row.bindingId && list.some((p) => p.id === row.bindingId)) {
        card.appendChild(el('button', { class: 'b', style: 'margin:5px 5px 0 0', onclick: () => { stashEditor(); S(t.id).prog = row.bindingId; switchView('editor'); } }, 'Edit control binding'));
      }
      if (t.role === 'prog' && row.programId && list.some((p) => p.id === row.programId)) {
        card.appendChild(el('button', { class: 'b', style: 'margin:5px 5px 0 0', onclick: () => { stashEditor(); S(t.id).prog = row.programId; switchView('editor'); } }, 'Inspect procedure'));
      }
    }
    return card;
  }
  function loopBServicePathsCard(data, t) {
    const targets = [
      { label: 'Loop B main link', id: 'comms.service_connection_b', controlId: 'comms.receiver_b.repair_button', bindingId: 'bind.receiver_b_repair_button' },
      { label: 'Loop B backup link', id: 'comms.service_connection_b2', controlId: 'comms.receiver_b.repair_backup_button', bindingId: 'bind.receiver_b2_repair_button' },
    ];
    const serviceProcedure = data && data.serviceProcedure;
    const defaultSpareLine = serviceProcedure && serviceProcedure.active && typeof serviceProcedure.active.text === 'string'
      ? serviceProcedure.active.text.split(/\r?\n/).find((line) => /^\s*spare\s*:/.test(line))
      : null;
    const procedureDefault = defaultSpareLine ? defaultSpareLine.trim() : 'spare default unavailable';
    const card = el('div', { class: 'card' }, el('div', { style: 'margin-bottom:8px' }, 'Either link provides controller access; both provide redundancy.'));
    const table = el('table');
    table.appendChild(el('tr', null, el('th', null, 'Target'), el('th', null, 'Condition'), el('th', null, 'Physical repair control'), el('th', null, 'Current binding')));
    for (const target of targets) {
      const record = data && data.controlRecords && data.controlRecords[target.controlId];
      const binding = record && Array.isArray(record.bindings) ? record.bindings.find((entry) => entry.id === target.bindingId) : null;
      const program = data && data.bindingPrograms && data.bindingPrograms[target.bindingId];
      const currentBinding = program && Array.isArray(program.bindings) ? program.bindings.find((entry) => entry.id === target.bindingId) : null;
      const effectiveOperands = currentBinding && Array.isArray(currentBinding.operands) ? currentBinding.operands.map((operand) => `${operand.name} = ${operand.value}`).join(' · ') : 'operands unknown';
      const local = OPS.consoles && OPS.consoles.controlRecord ? safe(() => OPS.consoles.controlRecord(target.controlId), null) : null;
      const panelControl = OPS.panelControls && typeof OPS.panelControls.record === 'function' ? safe(() => OPS.panelControls.record(target.controlId), null) : null;
      const panelLegend = panelControl && panelControl.legend || '';
      const controlLabel = record && record.label || local && local.label || target.controlId;
      const where = local && local.where || 'location unavailable';
      const bindingText = currentBinding ? `${currentBinding.id} r${currentBinding.rev === undefined ? '?' : currentBinding.rev} · ${currentBinding.targetName || currentBinding.target || binding && binding.entry || 'entry unknown'} · ${effectiveOperands}` : binding ? `${binding.id} r${binding.rev === undefined ? '?' : binding.rev} · ${binding.entry || 'entry unknown'} · operands unknown` : 'Unknown · no installed binding record';
      const controlText = [panelLegend, controlLabel, target.controlId, where].filter(Boolean).join(' · ');
      table.appendChild(el('tr', null,
        el('td', { class: 'v' }, target.label, el('div', { class: 'dim mono' }, target.id)),
        el('td', { class: 'v dim' }, 'Condition · UNKNOWN · no independent per-link observation reported'),
        el('td', { class: 'v dim' }, controlText),
        el('td', { class: 'v dim' }, bindingText, el('div', { class: 'dim', style: 'margin-top:4px' }, 'Procedure default · ' + procedureDefault))));
    }
    card.appendChild(table);
    return card;
  }
  RENDER.work = (main, t, full) => {
    if (!full && busy()) return;
    const keep = main.scrollTop;
    main.innerHTML = '';
    const data = overviewData(t);
    main.appendChild(sectionTitle('Work · operations and their actual origin'));
    if (!data) main.appendChild(el('div', { class: 'card dim' }, 'Reading run, fault and equipment state from the simulation.'));
    const rows = workRowsFor(t, data);
    if (!rows) main.appendChild(el('div', { class: 'card dim' }, 'Run and work records are unavailable from the simulation.'));
    else {
      const live = rows.filter((r) => !['completed', 'failed'].includes(r.state));
      const recent = rows.filter((r) => r.state === 'completed' || r.state === 'failed').slice(0, 10);
      main.appendChild(sectionTitle('Current work'));
      if (!live.length) main.appendChild(el('div', { class: 'card dim' }, 'No current work is reported at this terminal.'));
      else main.appendChild(workRowsTable(live, t, () => RENDER.work(main, t, true)));
      main.appendChild(sectionTitle('Recent work'));
      if (recent.length) main.appendChild(workRowsTable(recent, t, () => RENDER.work(main, t, true)));
      const selected = workDetailFor(t, data, S(t.id).work || workKey(live[0] || recent[0]));
      if (selected) main.appendChild(workDetailCard(selected, t));
    }
    if (t.id === 'term.robotics.prog') {
      main.appendChild(sectionTitle('Loop B service links'));
      main.appendChild(loopBServicePathsCard(data, t));
    }
    if (['term.ops.main', 'term.ops.alt', 'term.thermal.prog'].includes(t.id)) {
      main.appendChild(sectionTitle('Loop B · controller path and independent measurements'));
      if (!data) main.appendChild(el('div', { class: 'card dim' }, 'Controller-path and loop state are being read from the simulation.'));
      else {
        const path = data.controllerPath;
        const pathQuality = path ? path.quality || 'none' : 'none';
        const pathStatus = data.controllerPathReachable
          ? (path ? fmtVal(path.v) : 'NO CURRENT SAMPLE')
          : 'NO CURRENT PATH · no controller reply available';
        main.appendChild(el('div', { class: 'card' }, el('h4', { style: 'margin-top:0' }, 'Controller path'),
          el('div', { class: 'mono' }, 'thermal.controller_b.link_status · ' + pathStatus),
          el('div', { class: 'dim mono', style: 'margin-top:4px' }, `SOURCE ${path ? path.src || 'thermal.controller_b' : 'thermal.controller_b'} · OBSERVED ${path ? fmtT(path.t) : '—'} · AGE ${path ? fmtAge(OPS.age(path)) : '—'} · QUALITY ${pathQuality}`)));
        main.appendChild(sectionTitle('Independent Loop B samples'));
        if (!data.loopReachable) main.appendChild(el('div', { class: 'card dim' }, 'No current path from this terminal to both loop sensors.'));
        else {
          const tbl = el('table');
          tbl.appendChild(el('tr', null, el('th', null, 'Equipment · field'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Observed'), el('th', null, 'Age'), el('th', null, 'Quality')));
          for (const field of ['flow', 'outlet_temperature']) {
            const sample = data.loop && data.loop[field];
            tbl.appendChild(el('tr', null, el('td', { class: 'v' }, 'thermal.loop_b.' + field), el('td', { class: 'v' }, sample ? fmtVal(sample.v) : '—'),
              el('td', { class: 'v dim' }, sample ? sample.src || '—' : '—'), el('td', { class: 'v' }, sample ? fmtT(sample.t) : '—'),
              el('td', { class: 'v' }, sample ? fmtAge(OPS.age(sample)) : '—'), el('td', { class: 'v ' + qualClass(sample ? sample.quality : 'none') }, sample ? sample.quality : 'none')));
          }
          main.appendChild(el('div', { class: 'card' }, tbl));
        }
        const active = Array.isArray(data.active) ? data.active : [];
        const hullTrip = active.find((a) => a.src === 'power.cb.s4.hull' || a.code === 'TRIP' && a.where === 'power.cb.s4.hull');
        if (hullTrip) {
          main.appendChild(sectionTitle('Observed hull-service supply · physical locations'));
          main.appendChild(el('div', { class: 'card' },
            el('div', { class: 'mono' }, `${hullTrip.id} · ${hullTrip.title || hullTrip.code} · ${hullTrip.acked ? 'ACKNOWLEDGED' : 'UNACKNOWLEDGED'} · ANNUNCIATION ACTIVE · ${fmtT(hullTrip.t)}`),
            el('div', { style: 'margin-top:6px' }, 'power.cb.s4.hull supplies power.cable.s4.hull and the sector 4 hull-service circuit for bnd.hull_door_4, the robot airlock. This door does not admit people.'),
            el('div', { class: 'dim', style: 'margin-top:4px' }, 'Inspect power.cable.s4.hull.fault and breaker supply before reclose. The physical CLOSE handle is at panel.power.cb.s4.hull in Switchgear & Storage; follow POWER-SERVICE §3 at doc.power. Loop B troubleshooting is in THERM-SERVICE §6 at doc.thermal, Machine Hall 1.')));
        }
        main.appendChild(sectionTitle('Separate service effects'));
        main.appendChild(el('div', { class: 'card dim' }, 'If the existing CLOSE succeeds, it restores robot-airlock power only; it does not repair either Loop B data link.'));
      }
    }
    main.scrollTop = keep;
  };
  // -- runs and traces (Ops: all runs; programming terminals: runs of listed programs)
  function traceBlock(r, tid) {
    const box = el('div', { class: 'card' });
    const dg = r.diag && typeof r.diag === 'object' ? r.diag : null;
    const code = dg ? dg.code : r.diag || null;
    const def = code ? OPS.diag.get(code) : null;
    const failStep = dg && dg.step !== undefined ? dg.step : r.step;
    const failEntry = (r.trace || []).slice().reverse().find((x) => x.diag || x.kind === 'error' || x.kind === 'fail');
    const lines = [];
    lines.push(`Run ${r.id} · source ${r.program} r${r.rev === undefined ? '?' : r.rev}`);
    lines.push(`Status ${String(r.status || '').toUpperCase()} · started ${fmtT(r.started)}${r.ended !== undefined && r.ended !== null ? ' · ended ' + fmtT(r.ended) : ''}`);
    // Note: provenance (spec §12.3): originating event, its source control or equipment, the binding or trigger and its revision, or the calling run.
    const og = r.origin || null;
    if (og && (og.event || og.source || og.binding || og.trigger)) {
      const ev = og.event && OPS.events && OPS.events.get ? OPS.events.get(og.event) : null;
      lines.push(`Origin ${[og.name || (ev && ev.event) || null, og.source || (ev && ev.source) || null].filter(Boolean).join(' · ') || '—'}${og.binding ? ' · binding ' + og.binding : og.trigger ? ' · trigger ' + og.trigger : ''}${og.rev ? ' r' + og.rev : ''}${og.event ? ' · ' + og.event : ''}`);
    } else if (r.parent) lines.push(`Origin RUN from ${r.parent}`);
    else if (r.by) lines.push(`Origin ${r.by}`);
    // Note: a Step line only for a failure/stop (with its instruction) or the step a live run is at.
    const live = r.status === 'running' || r.status === 'waiting';
    if (failStep !== undefined && failStep !== null && (failEntry || live || r.status === 'failed' || r.status === 'stopped')) {
      const cur = live ? (r.trace || []).slice().reverse().find((x) => x.step !== undefined && x.step !== null && String(x.step) === String(r.step)) : failEntry;
      lines.push(`${live ? (r.status === 'waiting' ? 'Waiting at step ' : 'At step ') : 'Step '}${String(failStep).padStart(3, '0')}${cur && cur.text ? ': ' + cur.text : ''}`);
    }
    box.appendChild(el('pre', null, lines.join('\n')));
    // Note: the navigable causal chain (event → binding → runs → commands → controllers) from LANG, when it holds this run.
    const chain = OPS.runs && OPS.runs.chainLines ? safe(() => OPS.runs.chainLines(r.id), []) || [] : [];
    if (chain.length > 1) { box.appendChild(el('h4', null, 'Causal chain')); box.appendChild(el('pre', { class: 'rec' }, chain.join('\n'))); }
    const terminal = OPS.term.get(tid), workData = terminal ? overviewData(terminal) : null;
    const relatedWork = terminal && workData ? (workRowsFor(terminal, workData) || []).find((w) => w.runId === r.id || w.robotRunId === r.id) : null;
    if (relatedWork) { box.appendChild(el('h4', null, 'Work detail')); box.appendChild(workDetailCard(relatedWork, terminal)); }
    // Note: no terminal stop: work is cancelled through its physical control or automatic condition and the installed logic (spec §12.5).
    if (code) {
      const refs = (dg && dg.refs && dg.refs.length ? dg.refs : def ? def.refs : []) || [];
      const target = dg ? dg.device || dg.target : null;
      // Note: diag.docTerminal may be an id or a printed label; resolve both to terminal ids so each location prints once.
      const docs = [...new Set([...(dg && dg.docTerminal ? [dg.docTerminal] : []), ...docTerminalsFor(refs, target)].map(termIdOf))];
      box.appendChild(el('pre', { class: 'bad' }, `${code} · ${def ? def.title : dg && dg.title ? dg.title : ''}`));
      box.appendChild(el('pre', null, [target ? 'Target: ' + target : null, dg && dg.id ? 'Diagnostic: ' + dg.id + ' · ' + fmtT(dg.t) : null, refs.length ? 'References: ' + refs.join(' · ') : null, docs.length ? 'Documentation: ' + docs.map(termWhere).join(' · ') : null].filter(Boolean).join('\n')));
    }
    const tr = r.trace || [];
    if (tr.length) {
      const tbl = el('table');
      tbl.appendChild(el('tr', null, el('th', null, 'Time'), el('th', null, 'Step'), el('th', null, 'Event'), el('th', null, 'Detail')));
      for (const x of tr.slice(-60)) {
        const d = x.diag ? (typeof x.diag === 'object' ? x.diag.code + (x.diag.id ? ' · ' + x.diag.id : '') : x.diag) : '';
        tbl.appendChild(el('tr', null, el('td', { class: 'v dim' }, fmtT(x.t)), el('td', { class: 'v' }, x.step !== undefined && x.step !== null ? String(x.step).padStart(3, '0') : ''),
          el('td', { class: 'v' + (x.diag ? ' bad' : '') }, (x.kind && !String(x.text || '').toUpperCase().startsWith(x.kind.toUpperCase()) ? x.kind.toUpperCase() + ' ' : '') + (x.text || '')),
          el('td', { class: 'v dim' }, [x.detail ? (typeof x.detail === 'string' ? x.detail : safe(() => JSON.stringify(x.detail), '')) : '', x.op ? 'op ' + (x.op.id || x.op) : '', d].filter(Boolean).join(' · '))));
      }
      box.appendChild(el('h4', null, 'Execution trace'));
      box.appendChild(tbl);
    }
    return box;
  }
  RENDER.runs = (main, t, full) => {
    if (!full && busy()) return;
    const data = overviewData(t);
    const R = runs();
    const workerReady = H.simThread && H.simThread.mode === 'worker' && H.simThread.ready;
    if (workerReady && !data) {
      main.innerHTML = '';
      main.appendChild(sectionTitle(t.role === 'prog' ? 'Runs of procedures held here' : 'Execution status · all controllers'));
      main.appendChild(el('div', { class: 'card dim' }, 'Reading current controller runs from the simulation worker.'));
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
    main.appendChild(sectionTitle(t.role === 'prog' ? 'Runs of procedures held here' : 'Execution status · all controllers'));
    if (!list.length) { main.appendChild(el('div', { class: 'card dim' }, 'No runs recorded.')); return; }
    const row = el('div', { class: 'row split' });
    const lst = el('div', { class: 'lst', style: 'width: 290px; flex: none; max-height: 60vh; overflow: auto', 'data-list': '', 'data-region': '', 'data-keep': 'runs-list' });
    if (!sel.run || !list.some((r) => r.id === sel.run)) sel.run = ((list.find((r) => r.status === 'running' || r.status === 'waiting')) || list.find((r) => r.status === 'failed') || list[0]).id;
    for (const r of list) {
      lst.appendChild(el('div', { class: 'it' + (r.id === sel.run ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': 'run:' + r.id, tabindex: '-1', onclick: () => { sel.run = r.id; RENDER.runs(main, t, true); } },
        el('div', { class: 'mono' }, r.id, el('span', { class: 'tag' + (r.status === 'failed' ? ' bad' : '') }, r.status)),
        el('div', { class: 'dim mono', style: 'font-size:10.5px' }, `${r.program} r${r.rev} · ${fmtT(r.started)}${r.diag ? ' · ' + (r.diag.code || r.diag) : ''}`)));
    }
    row.appendChild(lst);
    const cur = list.find((r) => r.id === sel.run) || safe(() => R && R.get(sel.run), null);
    row.appendChild(el('div', { class: 'grow', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'run-detail', 'aria-label': 'Run trace' }, cur ? traceBlock(cur, t.id) : null));
    main.appendChild(row);
    main.scrollTop = keep;
  };

  // -- diagnostics log (stable code + execution id + time)
  RENDER.diag = (main, t, full) => {
    if (!full && busy()) return;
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
    main.appendChild(sectionTitle('Diagnostics log'));
    if (!log.length) { main.appendChild(el('div', { class: 'card dim' }, 'No diagnostics logged.')); return; }
    const tbl = el('table', { 'data-list': '', 'data-region': '' });
    tbl.appendChild(el('tr', null, el('th', null, 'Time'), el('th', null, 'Code'), el('th', null, 'Execution'), el('th', null, 'Reported'), el('th', null, 'Device'), el('th', null, 'Origin')));
    for (const d of log) {
      // Note: Enter (or a click) on an entry with an execution opens that run's trace.
      const R = runs(), hasRun = !!(d.run && R && safe(() => R.get(d.run), null));
      tbl.appendChild(el('tr', { 'data-item': '', 'data-k': 'diag:' + d.id, tabindex: '-1', style: hasRun ? 'cursor:pointer' : null, onclick: hasRun ? () => { S(t.id).run = d.run; switchView('runs', { detail: true }); } : null }, el('td', { class: 'v dim' }, fmtT(d.t)), el('td', { class: 'v bad' }, d.code), el('td', { class: 'v' }, d.id),
        el('td', null, d.title || '', d.detail ? el('div', { class: 'dim', style: 'font-size:10.5px' }, d.detail) : null),
        el('td', { class: 'v' }, d.device || '—'),
        el('td', { class: 'v dim' }, [d.run, d.program ? d.program + (d.rev !== undefined && d.rev !== null ? ' r' + d.rev : '') : null, d.step !== undefined && d.step !== null ? 'step ' + String(d.step).padStart(3, '0') : null, d.terminal ? termLabel(d.terminal) : null].filter(Boolean).join(' · ') || '—')));
    }
    main.appendChild(el('div', { class: 'card' }, tbl));
    main.scrollTop = keep;
  };

  // -- caution and warning (90-ops-cw): annunciated alarms with class, location, source sensor, time and acknowledge state
  const CW_CLS = { emergency: 'EMERGENCY', warning: 'WARNING', caution: 'CAUTION' };
  const CW_LAMP = { emergency: '#d93a2b', warning: '#f08c00', caution: '#e0bd12' };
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
    b.appendChild(el('span', { class: 'n' }, (L.count > 1 ? L.count + ' alarms · ' : '') + (L.unacked ? L.unacked + ' not acknowledged' : 'acknowledged') + (b.tagName === 'BUTTON' && t ? ' · K: C&W' : '')));
  }
  RENDER.cw = (main, t, full) => {
    if (!full && busy()) return;
    const keep = main.scrollTop;
    const CW = cwApi();
    main.innerHTML = '';
    main.appendChild(sectionTitle('Caution & warning · ship-wide annunciator'));
    if (!CW) { main.appendChild(el('div', { class: 'card dim' }, 'Caution and warning system not installed.')); return; }
    const st = safe(() => CW.status(), null);
    if (!st || !st.alive) { main.appendChild(el('div', { class: 'card bad' }, 'C&W system not responding (no supply, battery exhausted).')); return; }
    if (!cwReach(t)) { main.appendChild(el('div', { class: 'card bad' }, 'No network path from this console to cw.system.')); return; }
    const list = safe(() => CW.active(), []) || [];
    const unacked = list.filter((a) => !a.acked);
    // Note: §12.3: acknowledging is a physical action: the desk's C&W ACKNOWLEDGE button fires its event and the installed binding decides.
    const ackId = CW_ACK[t.id] || null;
    const ackRec = ackId ? OPS.consoles.controlRecord(ackId) : null;
    const bar = el('div', { class: 'row', style: 'align-items:center; margin-bottom:8px; flex-wrap: wrap' },
      el('span', { class: unacked.length ? 'bad' : 'dim' }, unacked.length + ' not acknowledged'),
      el('span', { class: 'dim' }, 'supply ' + st.supply + ' · battery ' + Math.round(st.battery * 100) + ' %'),
      el('span', { class: 'dim' }, ackRec ? `acknowledge with the ${ackRec.label || ackId} button on this desk (${ackId}${ackRec.bindings.length ? ' → ' + ackRec.bindings.map((b) => b.entry || b.program).join(', ') : ' · no binding installed'})` : 'no acknowledge control fitted at this console'));
    // Note: C12-CORE for C12-FLIGHT: the desk ACK key is the physical cw.ack.* push-button (same control identity); its event reaches cw_acknowledge only through the installed binding.
    if (ackRec && OPS.controls && OPS.controls.get(ackId)) {
      bar.appendChild(el('button', { class: 'b', 'data-sk': 'k', 'data-sl': 'ACK', 'data-autofocus': '', onclick: () => {
        const ev = safe(() => OPS.controls.press(ackId, { terminal: t.id, by: 'player' }, { hold: false }), null);
        flash(ev ? `${ackId} PRESSED · ${ev.id} · ${ev.status === 'delivered' ? 'delivered to ' + (ev.delivered || []).map((d) => d.program || d.sub).join(', ') : ev.status === 'no-receiver' ? 'no binding installed · nothing started' : ev.reason || ev.status}` : 'no contact');
        RENDER.cw(main, t, true);
      } }, 'ACKNOWLEDGE'));
    }
    main.appendChild(bar);
    if (!list.length) main.appendChild(el('div', { class: 'card dim' }, 'No alarm annunciated. Advisories are in Diagnostics.'));
    else {
      const tbl = el('table', { 'data-list': '', 'data-region': '' });
      tbl.appendChild(el('tr', null, el('th', null, 'Class'), el('th', null, 'Alarm'), el('th', null, 'Location'), el('th', null, 'Source'), el('th', null, 'Since'), el('th', null, 'State')));
      for (const a of list) {
        tbl.appendChild(el('tr', { 'data-item': '', 'data-k': 'cw:' + a.id, tabindex: '-1' },
          el('td', { class: 'v', style: 'white-space:nowrap' }, el('span', { class: 'cwlamp' + (a.acked ? '' : ' flash'), style: 'background:' + CW_LAMP[a.cls] }), CW_CLS[a.cls]),
          el('td', null, a.title),
          el('td', { class: 'v' }, a.where || '—'),
          el('td', { class: 'v' }, a.src || '—'),
          el('td', { class: 'v dim' }, fmtT(a.t)),
          el('td', { class: 'v' + (a.acked ? ' dim' : ' bad') }, (a.acked ? 'acknowledged' + (a.ackBy ? ' · ' + termLabel(a.ackBy) : '') : 'NOT ACKNOWLEDGED') + (a.cond ? '' : ' · condition cleared'))));
      }
      main.appendChild(el('div', { class: 'card' }, tbl));
    }
    const hist = (safe(() => CW.history(30), []) || []).slice().reverse();
    if (hist.length) {
      main.appendChild(sectionTitle('Annunciator log'));
      const lg = el('div', { class: 'card mono', style: 'font-size:10.5px; white-space:pre-wrap' });
      lg.textContent = hist.map((h) => `${fmtT(h.t)}  ${String(h.what).padEnd(8)} ${(h.cls ? CW_CLS[h.cls] : '').padEnd(9)} ${h.title || h.id || ''}${h.where ? ' · ' + h.where : ''}${h.terminal ? ' · ' + termLabel(h.terminal) : ''}`).join('\n');
      main.appendChild(lg);
    }
    main.appendChild(el('div', { class: 'dim', style: 'font-size:10.5px; margin-top:6px' }, 'Thresholds, inhibits and power: CW-SYSTEM (documentation index). Annunciation policy is a program (CW_CTL), edited and saved at the life support or sector computers programming terminals.'));
    main.scrollTop = keep;
  };

  // -- contact opportunities
  RENDER.contacts = (main, t, full) => {
    if (!full && busy()) return;
    main.innerHTML = '';
    main.appendChild(sectionTitle('Contact opportunities · computed from the current trajectory'));
    const F = OPS.flight && OPS.flight.windows ? OPS.flight : null;
    if (!F) { main.appendChild(el('div', { class: 'card dim' }, 'Contact planning service not responding.')); return; }
    const ws = safe(() => F.windows(6), []) || [];
    if (!ws.length) { main.appendChild(el('div', { class: 'card dim' }, 'No feasible contact within the planning horizon.')); return; }
    const now = OPS.clock.t;
    const tbl = el('table', { 'data-list': '', 'data-region': '' });
    tbl.appendChild(el('tr', null, el('th', null, 'Window'), el('th', null, 'Endpoint'), el('th', null, 'Opens'), el('th', null, 'Closes'), el('th', null, 'Status'), el('th', null, 'In')));
    // Note: listed passes are numbered in order; the planner's window id (which skips infeasible passes) stays in the tooltip.
    for (const [wi, w] of ws.entries()) {
      const st = !w.feasible ? 'unreachable' : now < w.open ? 'forecast' : now <= w.close ? 'open' : 'closed';
      tbl.appendChild(el('tr', { 'data-item': '', 'data-k': 'cw:' + w.id, tabindex: '-1' }, el('td', { class: 'v', title: 'planner window ' + w.id }, 'Pass ' + (wi + 1), el('span', { class: 'pid dim' }, ' · ' + w.id)), el('td', { class: 'v' }, w.endpoint || '—'), el('td', { class: 'v' }, fmtT(w.open)), el('td', { class: 'v' }, fmtT(w.close)),
        el('td', { class: 'v ' + (st === 'open' ? 'acc' : st === 'unreachable' ? 'bad' : '') }, st.toUpperCase()),
        el('td', { class: 'v' }, st === 'forecast' ? fmtDur(w.open - now) : st === 'open' ? 'closes in ' + fmtDur(w.close - now) : '—')));
    }
    main.appendChild(el('div', { class: 'card' }, tbl));
    const st = OPS.flight.state ? safe(() => OPS.flight.state(), null) : null;
    if (st) main.appendChild(el('div', { class: 'card mono dim' }, `Orbit period ${fmtDur(st.period)} · phase ${fmtVal(st.orbitPhaseDeg)}° · ${st.inEclipse ? 'in eclipse · sun in ' + fmtDur(st.eclipseLeft) : 'sunlit · eclipse in ' + fmtDur(st.eclipseIn)}`));
  };

  // -- shared documentation index (manual → terminal)
  RENDER.docindex = (main, t, full) => {
    if (!full) return;
    main.innerHTML = '';
    main.appendChild(sectionTitle('Shared documentation index · manuals and their terminals'));
    let idx = OPS.content && OPS.content.docIndex ? safe(() => OPS.content.docIndex(), null) : null;
    if (!Array.isArray(idx) || !idx.length) {
      const best = new Map();
      for (const d of OPS.docs.list()) if (!best.has(d.id) || best.get(d.id).rev < d.rev) best.set(d.id, d);
      idx = [...best.values()].map((d) => ({ id: d.id, rev: d.rev, title: d.title, kind: d.kind, terminal: d.terminal }));
    }
    if (!idx.length) { main.appendChild(el('div', { class: 'card dim' }, 'Index empty.')); return; }
    const q = el('input', { type: 'text', placeholder: 'filter by reference or title', style: 'width: 280px; margin-bottom: 8px', 'data-slash': '', 'data-results': '', 'data-region': '', 'aria-label': 'Filter the index' });
    const tbl = el('table', { 'data-list': '', 'data-region': '' });
    const draw = () => {
      tbl.innerHTML = '';
      tbl.appendChild(el('tr', null, el('th', null, 'Manual'), el('th', null, 'Rev'), el('th', null, 'Title'), el('th', null, 'Held at')));
      const f = q.value.trim().toLowerCase();
      for (const d of idx) {
        const tt = d.terminal || (d.terminals && d.terminals[0]);
        const mid = d.manual || d.ref || d.id;
        if (f && !(`${mid} ${d.title} ${d.kind || ''} ${termLabel(tt)}`.toLowerCase().includes(f))) continue;
        tbl.appendChild(el('tr', { 'data-item': '', 'data-k': 'idx:' + mid, tabindex: '-1' }, el('td', { class: 'v' }, mid), el('td', { class: 'v' }, d.rev || ''), el('td', null, d.title || '', d.kind ? el('span', { class: 'tag' }, d.kind) : null), el('td', null, tt ? termWhere(tt) : d.terminalLabel || d.location || '—')));
      }
    };
    q.addEventListener('input', () => { draw(); roveAll(); });
    draw();
    main.appendChild(q);
    main.appendChild(el('div', { class: 'card' }, tbl));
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
  function lookupBlock(t) {
    const log = ui.termLog.get(t.id) || [];
    ui.termLog.set(t.id, log);
    const out = el('div', { class: 'term', tabindex: '0', 'data-scroll': '', 'data-region': '', 'aria-label': 'Lookup output' }, log.join('\n'));
    const inp = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-fk': 'lookup', 'data-slash': '', 'data-region': '', 'aria-label': 'Equipment, control, operation or run id', placeholder: 'id or id.field · read-only' });
    // Note: per-console lookup history recalled with Up/Down (no completion).
    const hist = ui.hist.get(t.id) || [];
    ui.hist.set(t.id, hist);
    let hi = hist.length, pending = '';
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
    return el('div', null, out, el('div', { class: 'prompt' }, inp, el('button', { class: 'b', onclick: go }, 'Look up')));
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
    main.appendChild(sectionTitle('Inspect · equipment, controls, operations and runs · read-only'));
    main.appendChild(lookupBlock(t));
    main.appendChild(el('div', { class: 'dim', style: 'font-size:10.5px; margin-top:6px' }, 'Lookups change nothing. Programs start from their physical controls or automatic triggers; edit and Save them in Programs.'));
  };

  // -- programs (Ops / Alt Ops): inspection only; each program shows how it is started
  function srcPre(text) { const p = el('pre', { class: 'code-ro mono', style: 'font-size:10.5px; white-space:pre; overflow:auto; max-height:40vh; margin:0' }); p.innerHTML = highlight(text || '', [], new Set()); return p; }
  RENDER.programs = (main, t, full) => {
    if (!full && busy()) return;
    const P = prog();
    const keep = main.scrollTop;
    main.innerHTML = '';
    main.appendChild(sectionTitle('Programs · inspection only'));
    if (!P) { main.appendChild(el('div', { class: 'card dim' }, 'controller unavailable')); return; }
    const list = safe(() => P.list(t.id), []) || [];
    if (!list.length) { main.appendChild(el('div', { class: 'card dim' }, 'No programs listed for this console.')); return; }
    const sel = S(t.id);
    if (!sel.pview || !list.some((p) => p.id === sel.pview)) sel.pview = list[0].id;
    const row = el('div', { class: 'row split' });
    const lst = el('div', { class: 'lst', style: 'width: 290px; flex: none; max-height: 60vh; overflow: auto', 'data-list': '', 'data-region': '', 'data-keep': 'prog-list' });
    for (const p of list) {
      lst.appendChild(el('div', { class: 'it' + (p.id === sel.pview ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': 'pv:' + p.id, tabindex: '-1', onclick: () => { sel.pview = p.id; RENDER.programs(main, t, true); } },
        el('div', { class: 'mono' }, p.name || p.id, p.running ? el('span', { class: 'tag' }, 'running') : null),
        el('div', { class: 'dim mono', style: 'font-size:10.5px' }, `${p.kind || 'procedure'} · r${p.activeRev || '—'} · ${p.host || '—'}`)));
    }
    row.appendChild(lst);
    const g = safe(() => P.get(sel.pview), null);
    const det = el('div', { class: 'grow', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'prog-detail', 'aria-label': 'Program record' });
    if (g) {
      const K = OPS.consoles;
      const st = K.programStarts(g.id);
      const editAt = OPS.term.list('prog').filter((x) => (safe(() => P.list(x.id), []) || []).some((p) => p.id === g.id)).map((x) => x.label);
      det.appendChild(el('pre', { class: 'rec' }, [`Program    ${g.name} · ${g.kind || 'procedure'}`, `Installed  r${g.active ? g.active.rev : '—'} on ${g.host || '—'}${g.active && g.active.appliedAt !== undefined && g.active.appliedAt !== null ? ' · since ' + fmtT(g.active.appliedAt) : ''}${g.running ? ' · RUNNING' : ''}`, ...(st.length ? st.map((x, i) => (i ? '           ' : 'Started by ') + K.startText(x)) : ['Started by no binding or trigger installed']), `Edited at  ${editAt.join(' · ') || '—'}`].join('\n')));
      det.appendChild(el('h4', null, 'Installed source'));
      det.appendChild(srcPre(g.active ? g.active.text : ''));
      const R = runs();
      const rs = R ? (safe(() => R.list({ program: g.id, limit: 3 }), []) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0)) : [];
      if (rs.length) { det.appendChild(el('h4', null, 'Latest run')); det.appendChild(traceBlock(safe(() => R.get(rs[0].id), null) || rs[0], t.id)); }
    }
    row.appendChild(det);
    main.appendChild(row);
    main.scrollTop = keep;
  };

  // -- control records (information, operations and programming terminals): identity, events, bindings with revisions, host, receivers, terminals
  RENDER.controls = (main, t, full) => {
    if (!full && busy()) return;
    const keep = main.scrollTop;
    const K = OPS.consoles;
    const sel = S(t.id);
    main.innerHTML = '';
    main.appendChild(sectionTitle('Physical controls · records'));
    const all = K.controls();
    if (!all.length) { main.appendChild(el('div', { class: 'card dim' }, 'No physical controls registered.')); return; }
    const q = el('input', { type: 'text', placeholder: 'filter by control id, label or subsystem', style: 'width: 280px; margin-bottom: 8px', 'data-slash': '', 'data-results': '', 'data-region': '', 'aria-label': 'Filter the controls', value: sel.cf || '' });
    const row = el('div', { class: 'row split' });
    const lst = el('div', { class: 'lst', style: 'width: 300px; flex: none; max-height: 60vh; overflow: auto', 'data-list': '', 'data-region': '', 'data-keep': 'ctl-list' });
    const det = el('div', { class: 'grow', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'ctl-detail', 'aria-label': 'Control record' });
    const drawDet = () => {
      det.innerHTML = '';
      const rec = sel.ctl ? K.controlRecord(sel.ctl) : null;
      if (!rec) { det.appendChild(el('div', { class: 'dim' }, 'Select a control.')); return; }
      const lines = K.controlLines(rec);
      if (rec.where) lines.splice(1, 0, `Location   ${rec.where}`);
      det.appendChild(el('pre', { class: 'rec' }, lines.join('\n')));
    };
    const draw = () => {
      lst.innerHTML = '';
      const f = q.value.trim().toLowerCase();
      sel.cf = q.value;
      const shown = all.filter((c) => !f || `${c.id} ${c.label || ''} ${c.subsystem || ''}`.toLowerCase().includes(f));
      if (!sel.ctl || !all.some((c) => c.id === sel.ctl)) sel.ctl = shown.length ? shown[0].id : null;
      for (const c of shown) lst.appendChild(el('div', { class: 'it' + (c.id === sel.ctl ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': 'ctl:' + c.id, tabindex: '-1', onclick: () => { sel.ctl = c.id; for (const x of lst.children) x.classList.toggle('on', x.getAttribute('data-k') === 'ctl:' + c.id); drawDet(); } },
        el('div', { class: 'mono' }, c.id), el('div', { class: 'dim', style: 'font-size:10.5px' }, `${c.label || ''}${c.kind ? ' · ' + c.kind : ''}${c.subsystem ? ' · ' + c.subsystem : ''}`)));
      if (!shown.length) lst.appendChild(el('div', { class: 'dim' }, 'no match'));
    };
    q.addEventListener('input', () => { draw(); drawDet(); roveAll(); });
    draw();
    drawDet();
    main.appendChild(q);
    row.appendChild(lst);
    row.appendChild(det);
    main.appendChild(row);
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
    const wrap = el('div', { class: 'code' + (readonly ? ' ro' : ''), tabindex: readonly ? null : '0', 'data-pane': readonly ? null : '', 'data-region': readonly ? null : '', 'data-fk': readonly ? null : (fk || 'code') + '-pane', 'aria-label': readonly ? null : 'Draft · Enter or E to edit' });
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
      const sp = el('span', { style: 'position:absolute; visibility:hidden; white-space:pre; font: ' + (getComputedStyle(ta).fontSize || '11.5px') + '/17px var(--mono, monospace)' }, 'M'.repeat(40));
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
  RENDER.editor = (main, t, full) => {
    const P = prog();
    if (!full) { if (ui.editor && ui.editor.side && !busy()) ui.editor.side(); return; }
    main.innerHTML = '';
    if (!P) return unavailable(main, 'controller unavailable · procedure store not responding');
    const sel = S(t.id);
    const list = safe(() => P.list(t.id), []) || [];
    // Note: fixed program list as a row above the editor so both code panes get the width.
    const bar = el('div', { class: 'row', style: 'align-items: center; gap: 6px; flex-wrap: nowrap; margin-bottom: 6px' });
    bar.appendChild(el('span', { class: 'dim', style: 'font-size:10px; letter-spacing:.18em; text-transform:uppercase; margin-right: 4px' }, 'Programs'));
    if (!sel.prog || !list.some((p) => p.id === sel.prog)) sel.prog = list.length ? list[0].id : null;
    // Note: the program list selects source for inspection and editing only (one Tab stop; Left/Right/Up/Down choose, Enter opens).
    // Note: one scrolling line keeps the Save row and both panes on screen however many programs a terminal holds.
    const chips = el('span', { class: 'row chiprow', style: 'gap: 6px; flex-wrap: nowrap; align-items: center; flex: 1; min-width: 0; overflow-x: auto; padding-bottom: 2px', 'data-list': 'h', 'data-region': '', role: 'listbox', 'aria-label': 'Programs' });
    bar.appendChild(chips);
    for (const p of list) {
      chips.appendChild(el('button', { class: 'chip' + (p.id === sel.prog ? ' on' : ''), 'data-prog': p.id, 'data-item': '', 'data-opens': '', 'data-autofocus': p.id === sel.prog ? '' : null, tabindex: '-1', title: `${p.kind || 'procedure'} · host ${p.host || '—'}`, onclick: () => { stashEditor(); sel.prog = p.id; sel.diags = null; sel.msg = null; RENDER.editor(main, t, true); } },
        p.name || p.id, el('span', { class: 'dim' }, ` r${p.activeRev || '—'}${p.kind && p.kind !== 'procedure' ? ' · ' + p.kind : ''}${ui.buffers.has(p.id) ? ' · unsaved' : p.hasDraft ? ' · not installed' : ''}${p.running ? ' · running' : ''}`)));
    }
    if (!list.length) bar.appendChild(el('span', { class: 'dim' }, 'none listed for this console'));
    const nn = el('input', { type: 'text', placeholder: 'new_procedure_name', spellcheck: 'false', autocomplete: 'off', style: 'width: 170px', 'data-fk': 'newproc', 'data-sk': 'n', 'data-sl': 'NEW PROC', 'aria-label': 'New procedure name' });
    const create = () => {
      const name = nn.value.trim();
      if (!name) return;
      const r = safe(() => P.create(name, t.id), null);
      if (r && r.ok) { sel.prog = r.id; sel.msg = 'Created ' + r.id; sel.diags = null; } else { sel.diags = (r && r.diags) || [{ code: '—', msg: 'create refused' }]; sel.msg = 'Create refused'; }
      RENDER.editor(main, t, true);
    };
    nn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
    bar.appendChild(el('span', { style: 'display: inline-flex; align-items: center; white-space: nowrap' }, nn));
    bar.appendChild(el('button', { class: 'b', onclick: create }, 'New'));
    main.appendChild(bar);
    // Note: the selected program's chip is scrolled into the visible part of its line.
    const onChip = chips.querySelector('button.chip.on');
    if (onChip) chips.scrollLeft = Math.max(0, onChip.offsetLeft - chips.offsetLeft - 24);
    ui.editor = { progId: null, view: null, side: null };
    if (!sel.prog) { main.appendChild(el('div', { class: 'card dim' }, 'Select a program.')); return; }
    const pg = safe(() => P.get(sel.prog), null);
    if (!pg) { main.appendChild(el('div', { class: 'card dim' }, 'Procedure record unavailable.')); return; }
    const activeText = pg.active ? pg.active.text || '' : '';
    // Note: three editor states (spec §12.4): installed source, unsaved edits, and a kept draft that Save refused.
    const kept = pg.draft && pg.draft.text !== activeText ? pg.draft : null;
    const savedText = kept ? kept.text : activeText;
    const draftText = ui.buffers.has(pg.id) ? ui.buffers.get(pg.id) : savedText;
    const K = OPS.consoles;
    const ls = K.lastSave(pg.id);
    if (kept && !sel.diags) {
      // Note: a kept draft shows its diagnostics again after leaving and reopening (LANG's stored ones, this session's Save, or a fresh check).
      if (Array.isArray(kept.diags)) sel.diags = kept.diags;
      else if (ls && ls.text === kept.text) sel.diags = ls.diags;
      else { const L = lang(); const v = L ? safe(() => L.validate(kept.text, { terminal: t.id, program: pg.id }), null) : null; sel.diags = v ? v.diags || [] : []; }
    }
    const dirty = el('span', { class: 'dirty' });
    const bad = new Set((sel.diags || []).filter((d) => d.line).map((d) => d.line));
    const lbl = (txt) => el('div', { class: 'dim', style: 'font-size:10px; letter-spacing:.14em; text-transform:uppercase; margin-bottom:3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis' }, txt);
    const edRow = el('div', { class: 'ed' });
    const cons = el('div', { class: 'cons', 'data-fk': 'consequence', role: 'note', 'aria-label': 'On Save' });
    let consT = 0;
    const drawCons = (text) => { cons.innerHTML = ''; cons.appendChild(el('b', null, 'On Save')); for (const l of safe(() => K.consequence(pg.id, text), []) || []) cons.appendChild(el('div', null, l)); };
    const ed = codeView(draftText, { readonly: false, badLines: bad, fk: 'draft', onChange: (v) => { if (v !== savedText) ui.buffers.set(pg.id, v); else ui.buffers.delete(pg.id); setDirty(); clearTimeout(consT); consT = setTimeout(() => drawCons(v), 400); } });
    const stateEl = el('span', { class: 'edstate', 'data-fk': 'edstate', role: 'status' });
    function setDirty() {
      const unsaved = ed.ta.value !== savedText;
      dirty.textContent = unsaved ? '· unsaved edits' : '';
      const rv = pg.active ? 'r' + pg.active.rev : 'nothing';
      stateEl.className = 'edstate ' + (unsaved ? 'st-unsaved' : kept ? 'st-invalid' : 'st-inst');
      stateEl.textContent = unsaved ? `UNSAVED EDITS · ${rv} installed and running` : kept ? `DRAFT NOT INSTALLED · Save refused · ${rv} keeps running` : `INSTALLED ${rv} · draft is the installed source`;
    }
    // Note: the installed revision pane can be folded so long SETTINGS lines of the draft fit on narrow screens.
    const fold = (v) => { stashEditor(); sel.foldActive = v; RENDER.editor(main, t, true); };
    const aLbl = `Installed r${pg.active ? pg.active.rev : '—'} · ${pg.host || 'host'}${pg.active && pg.active.appliedAt !== undefined && pg.active.appliedAt !== null ? ' · since ' + fmtT(pg.active.appliedAt) : ''}`;
    if (sel.foldActive) edRow.appendChild(el('button', { class: 'b', title: aLbl, 'data-sk': 'f', 'data-sl': 'UNFOLD INSTALLED', style: 'flex: none; writing-mode: vertical-rl; padding: 8px 3px; letter-spacing: 0.12em', onclick: () => fold(false) }, 'Installed r' + (pg.active ? pg.active.rev : '—') + ' ▸'));
    else edRow.appendChild(el('div', { style: 'flex: 1; min-width: 0' }, el('div', { class: 'row', style: 'gap: 6px; align-items: baseline' }, el('div', { style: 'flex: 1; min-width: 0' }, lbl(aLbl)), el('button', { class: 'chip', 'data-sk': 'f', 'data-sl': 'FOLD INSTALLED', style: 'padding: 0 6px; font-size: 10px; flex: none', title: 'Fold the installed revision', onclick: () => fold(true) }, '◂ fold')), codeView(activeText, { readonly: true, fk: 'active' })));
    edRow.appendChild(el('div', { style: 'flex: 1; min-width: 0' }, el('div', { class: 'row', style: 'gap: 6px' }, lbl(`Draft${kept && kept.savedAt !== undefined && kept.savedAt !== null ? ' · kept ' + fmtT(kept.savedAt) : ''}`), dirty, el('span', { class: 'grow' })), ed));
    ui.editor = { progId: pg.id, view: ed, side: null, base: savedText };
    setDirty();
    drawCons(draftText);
    // Note: the one editing action is Save: validate and, if valid and compatible with live state, install at the next interpreter boundary.
    const act = (what) => {
      ed.renumber();
      stashEditor();
      const text = ed.ta.value;
      if (what === 'save') {
        const r = K.save(pg.id, text, t.id);
        const g2 = safe(() => P.get(pg.id), null);
        if (r.ok || (g2 && g2.draft && g2.draft.text === text)) ui.buffers.delete(pg.id);
        const errs = (r.diags || []).filter((d) => d.severity !== 'warning');
        if (r.ok) {
          sel.diags = r.diags && r.diags.length ? r.diags : null;
          // Note: LANG's note may repeat the revision and host; print each fact once.
          const hm = new RegExp('^r' + r.rev + ' installed on ([^·]+?)\\s*(?:·\\s*|$)').exec(r.note || '');
          const rest = hm ? (r.note || '').slice(hm[0].length) : r.note || '';
          sel.msg = r.installed === false || /no change/.test(r.note || '') ? `No change · r${r.rev} remains installed · nothing reissued` : `Saved · installed r${r.rev}${hm ? ' on ' + hm[1] : ''}${rest ? ' · ' + rest : ''}`;
        }
        else {
          sel.diags = r.diags || [];
          const nt = r.note || '';
          sel.msg = ['Save refused', /keeps running|nothing installed/.test(nt) ? null : pg.active ? 'r' + pg.active.rev + ' keeps running' : 'nothing installed', /draft/.test(nt) ? null : 'draft kept', errs.length ? errs.length + ' diagnostic(s)' : null, r.diagId && !nt.includes(r.diagId) ? r.diagId : null, nt || null].filter(Boolean).join(' · ');
        }
      } else if (what === 'copy') { ed.ta.value = activeText; ed.refresh(); ui.buffers.set(pg.id, activeText); sel.msg = 'Draft replaced with the installed revision (not saved)'; sel.diags = null; }
      RENDER.editor(main, t, true);
    };
    ui.editor.act = act;
    // Note: S is the only installing key; C replaces the draft (discards edits) and is armed.
    main.appendChild(el('div', { class: 'row', style: 'margin: 8px 0 4px; gap: 6px; flex-wrap: wrap; align-items: center', 'data-region': '' },
      el('button', { class: 'b pri', 'data-act': 'save', 'data-sk': 's', 'data-sl': 'SAVE', onclick: () => act('save') }, 'Save'),
      el('button', { class: 'b', 'data-act': 'copy', 'data-sk': 'c', 'data-sl': 'REVERT DRAFT', 'data-arm': '', onclick: () => act('copy') }, 'Revert draft to installed'),
      stateEl,
      sel.msg ? el('span', { class: 'mono', role: 'status', 'data-fk': 'save-msg', style: 'margin-left: 8px; font-size: 11px' }, sel.msg) : null));
    main.appendChild(cons);
    main.appendChild(edRow);
    // Note: diagnostics are a keyboard list; Enter jumps to the offending draft line.
    const dl = el('div', { 'data-list': '', 'data-region': '' });
    (sel.diags || []).forEach((d, i) => dl.appendChild(el('div', { class: 'diag', 'data-item': '', 'data-k': 'dg:' + i + ':' + d.code, tabindex: '-1', role: 'button', onclick: () => { if (d.line) ed.gotoLine(d.line); } }, fmtDiag(d))));
    // Note: diagnostics sit between the Save row and the panes so a refused Save is visible without scrolling.
    main.insertBefore(dl, edRow);
    // Note: the latest run of this procedure, refreshed live under the editor.
    const side = el('div', { tabindex: '0', 'data-scroll': '', 'data-region': '', 'data-fk': 'latest-run', 'aria-label': 'Latest run' });
    main.appendChild(side);
    const drawSide = () => {
      const R = runs();
      side.innerHTML = '';
      if (!R) return;
      const rs = (safe(() => R.list({ program: pg.id, limit: 5 }), []) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0));
      if (!rs.length) return;
      const cur = safe(() => R.get(rs[0].id), null) || rs[0];
      side.appendChild(el('h3', { style: 'margin-top: 10px' }, 'Latest run'));
      side.appendChild(traceBlock(cur, t.id));
    };
    drawSide();
    ui.editor.side = drawSide;
  };

  // -- programming terminal: readings and command history
  RENDER.readings = (main, t, full) => {
    if (!full && busy()) return;
    const keep = main.scrollTop;
    main.innerHTML = '';
    const devs = OPS.equip.list((e) => !e.control && (t.caps.includes(e.subsystem) || (t.subsystem && e.subsystem === t.subsystem)));
    main.appendChild(sectionTitle('Readings · requested and observed, with source and age'));
    if (!devs.length) { main.appendChild(el('div', { class: 'card dim' }, 'No equipment registered for this console\'s subsystems.')); }
    for (const d of devs) {
      const tbl = el('table');
      tbl.appendChild(el('tr', null, el('th', null, 'Member'), el('th', null, 'Kind'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Sampled'), el('th', null, 'Age'), el('th', null, 'Quality')));
      let reachD = true;
      for (const m of membersOf(d, ['obs', 'setting'])) {
        const { s, reach } = readField(t.id, d, m.name);
        reachD = reach;
        tbl.appendChild(el('tr', null, el('td', { class: 'v' }, m.name), el('td', { class: 'v dim' }, m.kind === 'setting' ? 'setting' : 'obs'), el('td', { class: 'v' }, s ? fmtVal(s.v) : '—'), el('td', { class: 'v dim' }, s ? s.src || '' : ''), el('td', { class: 'v dim' }, s ? fmtT(s.t) : '—'), el('td', { class: 'v' }, s ? fmtAge(OPS.age(s)) : '—'), el('td', { class: 'v ' + qualClass(s ? s.quality : 'none') }, s ? s.quality : 'none')));
      }
      main.appendChild(el('div', { class: 'card', 'data-sec': d.id }, el('h4', { style: 'margin-top:0' }, d.id, el('span', { class: 'dim', style: 'font-weight:300; margin-left:8px' }, (d.label && d.label !== d.id ? d.label + ' · ' : '') + d.interfaces.map((i) => i.code + ' v' + i.version).join(', ')), el('span', { class: 'tag' + (reachD ? '' : ' bad') }, reachD ? 'responding' : 'no path')), tbl));
    }
    const ids = new Set(devs.map((d) => d.id));
    const opsL = OPS.op.list((o) => ids.has(o.device)).slice(-40).reverse();
    main.appendChild(sectionTitle('Command history · operations issued to these units'));
    if (!opsL.length) main.appendChild(el('div', { class: 'card dim' }, 'No operations recorded.'));
    else {
      const tbl = el('table');
      tbl.appendChild(el('tr', null, el('th', null, 'Operation'), el('th', null, 'Device · member'), el('th', null, 'Origin'), el('th', null, 'Status'), el('th', null, 'Progress'), el('th', null, 'Updated')));
      for (const o of opsL) {
        const og = o.origin || {};
        tbl.appendChild(el('tr', null, el('td', { class: 'v' }, o.id + ' ' + o.kind), el('td', { class: 'v' }, o.device + '.' + o.member), el('td', { class: 'v dim' }, [og.program ? og.program + ' r' + og.rev : null, og.run, og.step ? 'step ' + og.step : null, og.terminal ? termLabel(og.terminal) : null].filter(Boolean).join(' · ') || '—'),
          el('td', { class: 'v ' + (OPS.op.failed(o) ? 'bad' : '') }, o.status + (o.error ? ' · ' + o.error.code : '')), el('td', { class: 'v' }, Number.isFinite(o.progress) ? Math.round(o.progress * 100) + ' %' : ''), el('td', { class: 'v dim' }, fmtT(o.updated))));
      }
      main.appendChild(el('div', { class: 'card' }, tbl));
    }
    main.scrollTop = keep;
  };

  // -- equipment panel: the device's own instruments and the controls its hardware has, issued with the panel as local origin
  RENDER.panel = (main, t, full) => {
    if (!full && busy()) return;
    const P = t.panel, sel = S(t.id);
    const keep = main.scrollTop;
    main.innerHTML = '';
    const dev = OPS.equip.get(P.device);
    main.appendChild(sectionTitle('Local panel · hardwired to ' + P.device));
    if (!dev) { main.appendChild(el('div', { class: 'card dim' }, 'Device not registered.')); return; }
    const ifs = (dev.interfaces || []).map((i) => i.code + ' v' + i.version).join(', ');
    main.appendChild(el('div', { class: 'card' }, el('div', null, el('b', { style: 'font-weight:500' }, dev.label || dev.id), el('span', { class: 'dim mono', style: 'margin-left:8px' }, dev.id + (ifs ? ' · ' + ifs : ''))),
      el('div', { class: 'dim', style: 'font-size:10.5px; margin-top:3px' }, 'Local instruments over the panel\'s own wiring; no network path is used. ' + (P.supply === 'mech' ? 'Mechanical position indicator and handle; works without supply.' : 'Panel is fed from the device supply.'))));
    const tbl = el('table');
    tbl.appendChild(el('tr', null, el('th', null, 'Reading'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Sampled'), el('th', null, 'Age'), el('th', null, 'Quality')));
    for (const f of P.fields) {
      if (!OPS.memberOf(dev.id, f) && !(dev.impl && dev.impl.read && safe(() => dev.impl.read(f, { terminal: t.id, local: true }), null))) continue;
      const { s } = readField(t.id, dev, f);
      tbl.appendChild(el('tr', null, el('td', { class: 'v' }, f), el('td', { class: 'v' }, s ? fmtVal(s.v) : '—'), el('td', { class: 'v dim' }, s ? s.src || '—' : '—'), el('td', { class: 'v dim' }, s ? fmtT(s.t) : '—'), el('td', { class: 'v' }, s ? fmtAge(OPS.age(s)) : '—'), el('td', { class: 'v ' + qualClass(s ? s.quality : 'none') }, s ? s.quality : 'none')));
    }
    main.appendChild(sectionTitle('Readings'));
    main.appendChild(el('div', { class: 'card' }, tbl));
    main.appendChild(sectionTitle('Controls fitted · each contact fires its event; installed bindings decide what happens'));
    const cc = el('div', { class: 'card', 'data-region': '' });
    const K = OPS.consoles;
    if (!P.controls.length) cc.appendChild(el('div', { class: 'dim' }, 'No local controls fitted on this panel. Commands reach this unit only through its controller programs.'));
    const said = (r) => (r.fired ? `${r.control} ${r.event} · ${r.ev ? r.ev.id + ' · ' : ''}${r.ok ? 'delivered to ' + ((r.ev && r.ev.delivered) || []).map((d) => d.program || d.sub).join(', ') : r.why || 'not delivered'}` : r.op ? `${r.control} · ${r.op.id} · ${r.op.status}` : `${r.control || ''} · ${r.why || 'no response'}`);
    for (const [label, kind, member, hint, key, phys] of P.controls) {
      if (!phys && !OPS.memberOf(dev.id, member)) continue;
      const cid = K.panelControlId(t.id, member);
      const rec = K.controlRecord(cid);
      const bnd = rec && rec.bindings.length ? rec.bindings.map((b) => `${b.event} → ${b.entry || b.program}${b.rev ? ' r' + b.rev : ''}`).join(' · ') : 'no binding installed';
      const info = el('span', { class: 'dim', style: 'font-size:10.5px' }, `${hint} · ${cid} · ${bnd}`);
      if (kind === 'call') {
        cc.appendChild(el('div', { class: 'row', style: 'align-items:center; margin: 3px 0' },
          el('button', { class: 'b', 'data-ctl': member, 'data-sk': key || null, 'data-sl': label.split(' ')[0].toUpperCase(), 'data-arm': key ? '' : null, 'data-autofocus': cc.querySelector('[data-autofocus]') ? null : '', onclick: () => { sel.msg = said(K.panelPress(t.id, member)); RENDER.panel(main, t, true); } }, label), info));
      } else {
        // Note: a rotary selector with labelled detents; turning to another detent fires SELECTED(value).
        const pos = rec ? rec.position : null;
        const det = (rec && OPS.controls.get(cid) && OPS.controls.get(cid).values) || [];
        const wrap = el('div', { class: 'row', style: 'align-items:center; margin: 3px 0; gap: 4px; flex-wrap: wrap' }, el('span', { style: 'min-width: 150px' }, label));
        det.forEach((v, i) => wrap.appendChild(el('button', { class: 'chip' + (v === pos ? ' on' : ''), 'data-ctl': member + ':' + v, 'aria-pressed': v === pos ? 'true' : 'false', onclick: () => { sel.msg = said(K.panelPress(t.id, member, v)); RENDER.panel(main, t, true); } }, v)));
        wrap.appendChild(info);
        cc.appendChild(wrap);
      }
    }
    if (sel.msg) cc.appendChild(el('div', { class: 'mono', style: 'margin-top:6px' }, sel.msg));
    main.appendChild(cc);
    const opsL = OPS.op.list((o) => o.device === dev.id).slice(-12).reverse();
    main.appendChild(sectionTitle('Operations on this unit · all origins'));
    if (!opsL.length) main.appendChild(el('div', { class: 'card dim' }, 'No operations recorded.'));
    else {
      const t2 = el('table');
      t2.appendChild(el('tr', null, el('th', null, 'Operation'), el('th', null, 'Member'), el('th', null, 'Origin'), el('th', null, 'Status'), el('th', null, 'Updated')));
      for (const o of opsL) {
        const og = o.origin || {};
        t2.appendChild(el('tr', null, el('td', { class: 'v' }, o.id), el('td', { class: 'v' }, o.member), el('td', { class: 'v dim' }, og.local ? 'local panel' : [og.program ? og.program + ' r' + og.rev : null, og.run, og.terminal ? termLabel(og.terminal) : null].filter(Boolean).join(' · ') || '—'),
          el('td', { class: 'v ' + (OPS.op.failed(o) ? 'bad' : '') }, o.status + (o.error ? ' · ' + o.error.code : '')), el('td', { class: 'v dim' }, fmtT(o.updated))));
      }
      main.appendChild(el('div', { class: 'card' }, t2));
    }
    main.scrollTop = keep;
  };

  // -- documentation terminal
  function heldHere(tid) {
    const best = new Map();
    for (const d of OPS.docs.atTerminal(tid)) if (!d.aliasOf && (!best.has(d.id) || best.get(d.id).rev < d.rev)) best.set(d.id, d);
    return [...best.values()];
  }
  function ifaceHere(tid, code, version) {
    const d = OPS.catalog.get(code, version);
    if (!d || !d.manual) return false;
    const m = OPS.docs.get(d.manual, d.manualRev) || OPS.docs.get(d.manual);
    return !!m && (m.terminal === tid || (m.terminals || []).includes(tid));
  }
  function docSearch(tid, q) {
    const Q = q.trim().toLowerCase();
    const res = [];
    if (!Q) return res;
    const man = heldHere(tid);
    const rr = OPS.content && OPS.content.resolveRef ? safe(() => OPS.content.resolveRef(q.trim()), null) : null;
    if (rr && rr.section) {
      const d = man.find((x) => x.id === rr.manual);
      if (d) {
        const target = d.id + ' §' + rr.section;
        const matched = rr.matchedRef && rr.matchedRef !== target ? rr.matchedRef + ' → ' + target : null;
        res.push({ kind: 'manual', id: target, title: rr.heading || d.title, d, sec: rr.section, matchLabel: matched });
      }
    }
    for (const d of man) if (!(rr && rr.section && d.id === rr.manual) && [d.id, d.ref, d.code, d.title, ...(d.aliases || [])].some((x) => x && String(x).toLowerCase().includes(Q))) res.push({ kind: 'manual', id: d.id, title: d.title, d });
    for (const c of OPS.catalog.list()) {
      if (!ifaceHere(tid, c.code, c.version)) continue;
      if (c.code.toLowerCase().includes(Q) || String(c.title).toLowerCase().includes(Q)) res.push({ kind: 'interface', id: c.code + ' v' + c.version, title: c.title, c });
      for (const m of Object.values(c.members)) if (m.name.toLowerCase() === Q || (Q.length > 3 && m.name.toLowerCase().includes(Q))) res.push({ kind: 'member', id: c.code + ' v' + c.version + ' · ' + m.name, title: m.kind, c, m });
    }
    for (const e of OPS.equip.list()) {
      if (!e.id.toLowerCase().includes(Q) && !String(e.label || '').toLowerCase().includes(Q)) continue;
      const here = e.docTerminal === tid || (e.interfaces || []).some((i) => ifaceHere(tid, i.code, i.version)) || (e.manual && man.some((d) => String(e.manual).startsWith(d.id)));
      if (here) res.push({ kind: 'equipment', id: e.id, title: e.label, e });
    }
    for (const g of OPS.diag.defs()) {
      if (!g.code.toLowerCase().includes(Q) && !String(g.title).toLowerCase().includes(Q)) continue;
      const here = (g.refs || []).some((r) => manualsFor(r).some((d) => d.terminal === tid || (d.terminals || []).includes(tid))) || man.some((d) => d.covers && (d.covers.errors || []).includes(g.code)) || (g.manual && man.some((d) => d.id === g.manual));
      if (here) res.push({ kind: 'error', id: g.code, title: g.title, g });
    }
    for (const r of OPS.records.list((x) => x.type === 'DRAWING' || x.kind === 'drawing')) if (String(r.id).toLowerCase().includes(Q)) res.push({ kind: 'record', id: r.id, title: r.title, r });
    return res.slice(0, 80);
  }
  const schematicGroups = new Set(['METHODS', 'EVENTS', 'OBSERVATIONS', 'SETTINGS', 'OTHER MEMBERS', 'ERROR CODES']);
  function renderSchematicBody(text) {
    const pre = el('pre', { class: 'mono draw schematic-doc' });
    let group = '';
    const methodNames = new Set(OPS.catalog.list().flatMap((c) => Object.entries(c.members || {}).filter(([, m]) => m.kind === 'op').map(([name]) => name)));
    const lines = String(text == null ? '' : text).split('\n');
    lines.forEach((raw, i) => {
      const line = raw.trim();
      if (schematicGroups.has(line)) {
        group = line;
        pre.appendChild(el('strong', { class: 'schematic-heading' }, line));
      } else if (group === 'METHODS' && methodNames.has(line) && raw === line) {
        pre.appendChild(el('strong', { class: 'schematic-method' }, line));
      } else {
        pre.append(...refNodes(raw));
      }
      if (i < lines.length - 1) pre.appendChild(document.createTextNode('\n'));
    });
    return pre;
  }
  function renderDocTable(spec) {
    const table = el('table', { class: 'doc-table' });
    const head = el('thead'), header = el('tr');
    for (const column of spec.columns || []) header.appendChild(el('th', { scope: 'col' }, column));
    head.appendChild(header);
    table.appendChild(head);
    const body = el('tbody');
    for (const row of spec.rows || []) {
      const tr = el('tr');
      for (const value of row) {
        const cell = el('td', { class: 'body' });
        cell.append(...refNodes(String(value == null ? '' : value)));
        tr.appendChild(cell);
      }
      body.appendChild(tr);
    }
    table.appendChild(body);
    return table;
  }
  function renderDocSteps(steps) {
    const list = el('ol', { class: 'doc-steps' });
    for (const step of steps || []) {
      const item = el('li');
      item.append(...refNodes(String(step)));
      list.appendChild(item);
    }
    return list;
  }
  function renderManual(d, focusSec) {
    if (d && d.aliasOf && OPS.content && OPS.content.resolveRef) {
      const alias = safe(() => OPS.content.resolveRef(d.id), null);
      const canonical = alias && OPS.docs.get(alias.manual, alias.rev);
      if (canonical && canonical.id !== d.id) return renderManual(canonical, alias.section);
    }
    const box = el('div', { class: 'card man' });
    box.appendChild(el('h1', null, d.title || d.id));
    box.appendChild(el('div', { class: 'mono dim' }, `${d.ref || d.id} · revision ${d.rev}${d.kind ? ' · ' + d.kind : ''}`));
    if (!OPS.docs.readable(d)) { box.appendChild(el('div', { class: 'bad mono', style: 'margin-top:10px' }, `Manual store ${d.store} not responding · contents unreadable`)); return box; }
    const cv = d.covers || {};
    const cl = [cv.interfaces && cv.interfaces.length ? 'Interfaces ' + cv.interfaces.join(', ') : null, cv.equipment && cv.equipment.length ? 'Equipment ' + cv.equipment.join(', ') : null, cv.errors && cv.errors.length ? 'Errors ' + cv.errors.join(', ') : null].filter(Boolean);
    if (cl.length) box.appendChild(el('div', { class: 'mono dim', style: 'font-size:10.5px; margin-top:3px' }, cl.join(' · ')));
    for (const s of d.sections || []) {
      // Note: CONTENT headings already carry their number ("§4.2  …"); prefix it only when missing.
      const hd = String(s.h || '');
      const title = hd.startsWith('§') || !s.n ? hd : '§' + s.n + '  ' + hd;
      const bodyTxt = Array.isArray(s.body) ? s.body.join('\n') : String(s.body === undefined || s.body === null ? '' : s.body);
      const schematic = /^(?:[^\n]*\n)?(?:METHODS|ERROR CODES)(?:\n|$)/m.test(bodyTxt);
      const body = s.table ? renderDocTable(s.table) : s.steps ? renderDocSteps(s.steps) : schematic ? renderSchematicBody(bodyTxt) : s.mono ? el('pre', { class: 'mono draw' }, refNodes(bodyTxt)) : el('div', { class: 'body' }, refNodes(bodyTxt));
      const sec = el('div', { class: 'sec', 'data-sec': s.n || '' }, title ? el('h2', null, title) : null, body);
      if (d.id === 'ROBOT-SERVICE' && String(s.n) === '8') {
        const robotService = OPS.catalog.get('ROB_SVC', 1);
        if (robotService) sec.appendChild(renderIface(robotService));
      }
      if (focusSec && String(s.n) === String(focusSec)) { sec.style.boxShadow = 'inset 3px 0 0 #ff7a1a'; sec.style.paddingLeft = '10px'; sec.id = 'ops-focus-sec'; }
      box.appendChild(sec);
    }
    for (const c of OPS.catalog.list()) if (c.manual === d.id) box.appendChild(renderIface(c));
    return box;
  }
  function typeTxt(p) {
    let s = p.type || (p.dim ? p.dim : '');
    if (p.unit) s += ' [' + p.unit + ']';
    if (p.values || p.enum) s += ' {' + (p.values || p.enum).join(' | ') + '}';
    return s || '—';
  }
  function rangeTxt(p) {
    const r = p.range || p.recommended || p.limits;
    if (!r) return '';
    if (Array.isArray(r)) return fmtVal(r[0]) + ' … ' + fmtVal(r[1]);
    if (typeof r === 'object') return [r.min !== undefined ? 'min ' + fmtVal(r.min) : '', r.max !== undefined ? 'max ' + fmtVal(r.max) : '', r.note || ''].filter(Boolean).join(' · ');
    return String(r);
  }
  const docLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  function diagnosticChecks(g) {
    const direct = g && g.checks;
    if (Array.isArray(direct) && direct.length) return direct.map(docLine).filter(Boolean);
    if (typeof direct === 'string' && direct.trim()) return [direct.trim()];
    const refs = g && Array.isArray(g.refs) ? g.refs : [];
    const checks = [], seen = new Set();
    const action = /\b(check|inspect|verify|confirm|read|measure|test|compare|look for)\b/i;
    for (const ref of refs) {
      const rr = OPS.content && OPS.content.resolveRef ? safe(() => OPS.content.resolveRef(ref), null) : null;
      if (!rr || !rr.section) continue;
      const d = OPS.docs.get(rr.manual, rr.rev);
      const s = d && (d.sections || []).find((x) => String(x.n) === String(rr.section));
      if (!s) continue;
      const base = String(rr.section).split('.')[0];
      const sections = [s, ...(d.sections || []).filter((x) => String(x.n) !== String(s.n) && String(x.n).startsWith(base + '.') && /read|check|inspect|verify|failed|error|troubleshoot/i.test(String(x.h || '')))];
      for (const section of sections) {
        const raw = Array.isArray(section.body) ? section.body.join('\n') : String(section.body == null ? '' : section.body);
        const sentences = raw.split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+/));
        for (const sentence of sentences) {
          const text = docLine(sentence);
          if (!text || !action.test(text)) continue;
          const checkRef = d.id + ' §' + section.n;
          const check = checkRef + ' · ' + text;
          if (seen.has(check)) continue;
          seen.add(check);
          checks.push(check);
          if (checks.length >= 5) return checks;
        }
      }
    }
    return checks;
  }
  function renderErrorCodes(codes) {
    const unique = [...new Set((codes || []).map((x) => typeof x === 'string' ? x : x && x.code).filter(Boolean))].sort();
    if (!unique.length) return null;
    const box = el('div', { class: 'sec related-errors' }, el('h2', null, 'Related errors'));
    for (const code of unique) box.appendChild(renderDiagDef(OPS.diag.get(code) || code, 'h3'));
    return box;
  }
  function renderMethodMember(c, m, showErrors) {
    const box = el('div', { class: 'sec' });
    box.appendChild(el('strong', { class: 'mono schematic-method' }, m.name));
    if (m.doc || m.title) box.appendChild(el('div', { class: 'body' }, docLine(m.doc || m.title)));
    const params = Object.entries(m.params || {});
    const lines = [];
    for (const [name, p] of params) {
      const detail = docLine(p.doc) || 'No parameter description is registered.';
      const optional = p.required === false || p.optional;
      const extra = optional ? ' (optional' + (p.default !== undefined ? '; default ' + fmtVal(p.default) : '') + ')' : p.default !== undefined ? ' (default ' + fmtVal(p.default) + ')' : '';
      const rr = rangeTxt(p);
      const range = rr ? ' · range ' + rr + ' (informative; not a representation limit)' : '';
      lines.push('  PARAM ' + name + ' : ' + typeTxt(p) + ' · ' + detail + extra + range);
    }
    const outcome = docLine(m.completion) || Object.entries(m.flags || {}).map(([k, v]) => k + ': ' + docLine(v)).join('; ') || 'Operation status is reported by its handle.';
    lines.push('  RETURN : ' + (m.result || '—') + ' · ' + outcome);
    box.appendChild(el('pre', { class: 'mono draw' }, refNodes(lines.join('\n'))));
    if (showErrors && m.errors && m.errors.length) box.appendChild(renderErrorCodes(m.errors));
    if (m.refs && m.refs.length) box.appendChild(el('div', { class: 'mono dim' }, refNodes(m.refs.join(' · '))));
    return box;
  }
  function renderMember(c, m) {
    if (m.kind === 'op') return el('div', { class: 'sec' }, el('h4', null, 'METHODS'), renderMethodMember(c, m, true));
    const box = el('div', { class: 'sec' });
    box.appendChild(el('h2', { class: 'mono' }, `${c.code} v${c.version} · ${m.name}`, el('span', { class: 'tag' }, m.kind), m.cap ? el('span', { class: 'tag' }, 'capability ' + m.cap) : null));
    if (m.doc || m.title) box.appendChild(el('div', { class: 'body' }, docLine(m.doc || m.title)));
    const lines = [];
    if (m.kind !== 'op') {
      lines.push(`Type · ${typeTxt(m)}`);
      if (m.default !== undefined) lines.push(`Default · ${fmtVal(m.default)}`);
      const rr = rangeTxt(m);
      if (rr) lines.push(`Range · ${rr}`);
      if (m.semantics || m.reports) lines.push(`${m.semantics || m.reports}`);
      if (m.protection) lines.push(`Protection · ${m.protection}`);
    }
    if (m.refs && m.refs.length) lines.push('', 'Refs · ' + m.refs.join(' · '));
    box.appendChild(el('pre', null, refNodes(lines.join('\n'))));
    return box;
  }
  function renderIface(c) {
    const box = el('div', { class: 'card man' });
    box.appendChild(el('h1', null, `${c.code} v${c.version} · ${c.title || ''}`));
    const alias = c.manual && OPS.content && OPS.content.resolveRef ? safe(() => OPS.content.resolveRef(c.manual), null) : null;
    const canonical = alias && alias.aliased && alias.section ? ` · documented under ${alias.manual} §${alias.section}` : '';
    box.appendChild(el('div', { class: 'mono dim' }, `Interface reference${c.manual ? ' · ' + c.manual + ' · revision ' + (c.manualRev || 1) + canonical : ''} · versions aboard: ${OPS.catalog.versions(c.code).map((v) => 'v' + v).join(', ')}`));
    if (c.doc) box.appendChild(el('div', { class: 'body', style: 'margin-top:6px' }, docLine(c.doc)));
    const methods = Object.values(c.members).filter((m) => m.kind === 'op');
    if (methods.length) {
      box.appendChild(el('h4', null, 'METHODS'));
      for (const m of methods) box.appendChild(renderMethodMember(c, m, false));
    }
    const errors = renderErrorCodes(methods.flatMap((m) => m.errors || []).concat(c.errors || []));
    if (errors) box.appendChild(errors);
    for (const kind of ['obs', 'setting', 'event']) {
      const ms = Object.values(c.members).filter((m) => m.kind === kind);
      if (!ms.length) continue;
      box.appendChild(el('h4', null, kind === 'obs' ? 'OBSERVATIONS' : kind === 'setting' ? 'SETTINGS' : 'EVENTS'));
      for (const m of ms) box.appendChild(renderMember(c, m));
    }
    return box;
  }
  function renderEquip(e) {
    const box = el('div', { class: 'card man' });
    box.appendChild(el('h1', null, e.id));
    const rows = [['Designation', e.label || '—'], ['Kind', e.kind || '—'], ['Subsystem', e.subsystem || '—'], ['Location', [e.location && e.location.area, e.location && e.location.room].filter(Boolean).join(' · ') || '—'], ['Host controller', e.host || '—'], ['Groups', (e.groups || []).join(', ') || '—']];
    for (const i of e.interfaces || []) { const c = OPS.catalog.get(i.code, i.version); rows.push(['Installed interface', `${i.code} v${i.version}${c ? ' · ' + c.title : ''}`]); rows.push(['Manual', c && c.manual ? `${c.manual} · revision ${c.manualRev || 1}` : e.manual || '—']); }
    if (e.manual) rows.push(['Equipment manual', e.manual]);
    if (e.record) rows.push(['Installation record', typeof e.record === 'string' ? e.record : safe(() => JSON.stringify(e.record), '')]);
    const tbl = el('table', { class: 'kv' });
    for (const [k, v] of rows) tbl.appendChild(el('tr', null, el('td', null, k), el('td', { class: 'v' }, v)));
    box.appendChild(tbl);
    box.appendChild(el('div', { class: 'dim', style: 'margin-top:6px; font-size:10.5px' }, 'Installation register entry. Present condition and reachability are not established by this record.'));
    return box;
  }
  function renderDiagDef(value, headingTag) {
    const code = typeof value === 'string' ? value : value && value.code;
    if (!code) return el('div', { class: 'card man' }, el('h1', null, 'Definition unavailable'));
    const g = typeof value === 'string' ? OPS.diag.get(code) : value;
    const registered = !!g;
    const title = registered && g.title && g.title !== code ? g.title : 'Definition unavailable';
    const box = el('div', { class: 'card man' });
    box.appendChild(el(headingTag || 'h1', null, `${code} · ${title}`));
    const sec = el('div', { class: 'sec error-fields' });
    const checks = registered ? diagnosticChecks(g) : [];
    const fields = registered ? [
      ['Meaning', docLine(g.semantics) || 'Meaning is not registered.'],
      ['Possible causes', Array.isArray(g.causes) && g.causes.length ? g.causes.join('; ') : 'No possible causes are registered.'],
      ['Checks', checks.length ? checks.join('\n') : 'No specific checks are registered.'],
      ['References', Array.isArray(g.refs) && g.refs.length ? g.refs.join(' · ') : 'No references are registered.'],
    ] : ['Meaning', 'Possible causes', 'Checks', 'References'].map((label) => [label, 'Definition unavailable.']);
    for (const [label, text] of fields) {
      const field = el('div', { class: 'body error-field' }, el('strong', null, label), el('div', null, refNodes(text)));
      sec.appendChild(field);
    }
    box.appendChild(sec);
    return box;
  }
  RENDER.search = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id);
    main.innerHTML = '';
    main.appendChild(sectionTitle('Search · equipment ID, interface code, operation name, manual reference or error code'));
    const q = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': 'Search', placeholder: 'e.g. ROB_SVC · robots.service_unit_a · replace_module · CTRL-LINK · E-LINK-0217', style: 'width: 100%; max-width: 560px' });
    q.value = sel.q || '';
    const res = el('div', { class: 'row split', style: 'margin-top: 8px' });
    const lst = el('div', { class: 'lst', style: 'width: 280px; flex: none; max-height: 60vh; overflow: auto', 'data-list': '', 'data-region': '', 'aria-label': 'Results' });
    const body = el('div', { class: 'grow', style: 'max-height: 64vh; overflow: auto; min-width: 0', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'doc-detail', 'aria-label': 'Document' });
    res.appendChild(lst); res.appendChild(body);
    const open = (r) => {
      sel.open = r.kind + ':' + r.id;
      body.innerHTML = '';
      if (r.kind === 'manual') { body.appendChild(renderManual(r.d, r.sec)); const f = body.querySelector('#ops-focus-sec'); if (f) setTimeout(() => safe(() => f.scrollIntoView({ block: 'start' })), 0); }
      else if (r.kind === 'interface') body.appendChild(renderIface(r.c));
      else if (r.kind === 'member') { const b = el('div', { class: 'card man' }, el('h1', null, `${r.c.code} v${r.c.version} · ${r.m.name}`), el('div', { class: 'mono dim' }, `${r.c.manual || ''} · revision ${r.c.manualRev || 1}`)); b.appendChild(renderMember(r.c, r.m)); body.appendChild(b); }
      else if (r.kind === 'equipment') body.appendChild(renderEquip(r.e));
      else if (r.kind === 'error') body.appendChild(renderDiagDef(r.g));
      else if (r.kind === 'record') body.appendChild(el('div', { class: 'card' }, el('pre', null, fmtRecord(r.r))));
      for (const c of lst.children) c.classList.toggle('on', c.dataset.k === sel.open);
      roveAll();
    };
    const run = () => {
      sel.q = q.value;
      lst.innerHTML = '';
      const rs = docSearch(t.id, q.value);
      if (!q.value.trim()) { lst.appendChild(el('div', { class: 'it dim' }, 'Enter a reference.')); body.innerHTML = ''; return; }
      if (!rs.length) { lst.appendChild(el('div', { class: 'it dim' }, 'Not held at this terminal. The shared index at Operations lists every manual and its terminal.')); body.innerHTML = ''; return; }
      for (const r of rs) lst.appendChild(el('div', { class: 'it', 'data-k': r.kind + ':' + r.id, 'data-item': '', 'data-opens': '', tabindex: '-1', onclick: () => open(r) }, el('div', { class: 'mono' }, r.matchLabel || r.id), el('div', { class: 'dim', style: 'font-size:10px; text-transform: uppercase; letter-spacing:.12em' }, r.kind + (r.title ? ' · ' + r.title : ''))));
      open(rs.find((r) => r.kind + ':' + r.id === sel.open) || rs[0]);
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(q._t); run(); } });
    q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(run, 160); });
    main.appendChild(el('div', { class: 'row', 'data-region': '' }, q, el('button', { class: 'b', onclick: run }, 'Search')));
    main.appendChild(res);
    run();
  };
  RENDER.manuals = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id);
    main.innerHTML = '';
    const man = heldHere(t.id);
    main.appendChild(sectionTitle('Manuals held at this terminal'));
    if (!man.length) { main.appendChild(el('div', { class: 'card dim' }, 'No manuals held here.')); return; }
    const row = el('div', { class: 'row split' });
    const lst = el('div', { class: 'lst', style: 'width: 280px; flex: none; max-height: 64vh; overflow: auto', 'data-list': '', 'data-region': '', 'data-keep': 'man-list', 'aria-label': 'Manuals' });
    const body = el('div', { class: 'grow', style: 'max-height: 64vh; overflow: auto; min-width: 0', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'man-detail', 'aria-label': 'Manual' });
    if (!sel.man || !man.some((d) => d.id === sel.man)) sel.man = man[0].id;
    for (const d of man) lst.appendChild(el('div', { class: 'it' + (d.id === sel.man ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': 'man:' + d.id, tabindex: '-1', onclick: () => { sel.man = d.id; RENDER.manuals(main, t, true); } }, el('div', { class: 'mono' }, (d.ref || d.id) + ' · r' + d.rev), el('div', { class: 'dim', style: 'font-size:10.5px' }, d.title)));
    body.appendChild(renderManual(man.find((d) => d.id === sel.man)));
    row.appendChild(lst); row.appendChild(body);
    main.appendChild(row);
  };
  RENDER.errors = (main, t, full) => {
    if (!full) return;
    main.innerHTML = '';
    main.appendChild(sectionTitle('Error catalogue · codes documented by manuals held here'));
    const man = heldHere(t.id);
    const codes = new Set();
    for (const g of OPS.diag.defs()) if ((g.refs || []).some((r) => manualsFor(r).some((d) => d.terminal === t.id || (d.terminals || []).includes(t.id))) || man.some((d) => d.covers && (d.covers.errors || []).includes(g.code))) codes.add(g.code);
    for (const d of man) for (const code of d.covers && d.covers.errors || []) codes.add(code);
    if (!codes.size) { main.appendChild(el('div', { class: 'card dim' }, 'No error references held here.')); return; }
    const box = el('div', { 'data-list': '', 'data-region': '' });
    for (const code of [...codes].sort()) { const c = renderDiagDef(OPS.diag.get(code) || code, 'h2'); c.setAttribute('data-item', ''); c.setAttribute('data-k', 'err:' + code); c.setAttribute('tabindex', '-1'); box.appendChild(c); }
    main.appendChild(box);
  };

  // -- stores terminal
  RENDER.stock = (main, t, full) => {
    if (!full) return;
    const sel = S(t.id);
    main.innerHTML = '';
    main.appendChild(sectionTitle('Stock catalogue · search by stock ID, item name, model or category'));
    const St = OPS.stores && OPS.stores.search ? OPS.stores : null;
    if (!St) { main.appendChild(el('div', { class: 'card dim' }, 'Inventory service not responding.')); return; }
    const q = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'aria-label': 'Search stock', placeholder: 'e.g. CTL_LINK · link · CL-2 · stores.locker_c', style: 'width: 100%; max-width: 480px' });
    q.value = sel.q || '';
    const row = el('div', { class: 'row split', style: 'margin-top: 8px' });
    const lst = el('div', { class: 'lst', style: 'width: 300px; flex: none; max-height: 62vh; overflow: auto', 'data-list': '', 'data-region': '', 'aria-label': 'Stock records' });
    const body = el('div', { class: 'grow', style: 'max-height: 64vh; overflow: auto; min-width: 0', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': 'stock-detail', 'aria-label': 'Stock record' });
    row.appendChild(lst); row.appendChild(body);
    const open = (id) => {
      sel.item = id;
      body.innerHTML = '';
      const it = safe(() => St.item(id), null);
      for (const c of lst.children) c.classList.toggle('on', c.dataset.id === id);
      roveAll();
      if (!it) { body.appendChild(el('div', { class: 'card dim' }, 'Record unavailable.')); return; }
      const box = el('div', { class: 'card man' });
      box.appendChild(el('h1', { class: 'mono' }, it.id));
      const tbl = el('table', { class: 'kv' });
      const spec = it.spec && typeof it.spec === 'object' ? Object.entries(it.spec).map(([k, v]) => k + ' ' + fmtVal(v)).join(' · ') : it.spec || '—';
      const res = Array.isArray(it.reservation) ? (it.reservation.length ? it.reservation.map((r) => r.text || [r.state, r.job, r.by, fmtT(r.t)].filter(Boolean).join(' · ')).join('\n') : 'none') : it.reservation ? (typeof it.reservation === 'object' ? [it.reservation.by || it.reservation.op || it.reservation.job, it.reservation.qty !== undefined ? 'qty ' + it.reservation.qty : null, it.reservation.t !== undefined ? fmtT(it.reservation.t) : null].filter(Boolean).join(' · ') : String(it.reservation)) : 'none';
      const loc = it.location && typeof it.location === 'object' ? [it.location.store, it.location.locker, it.location.slot, it.location.area, it.location.room].filter(Boolean).join(' · ') : it.location || '—';
      for (const [k, v] of [['Item', it.name || '—'], ['Model', it.model || '—'], ['Category', it.category || '—'], ['Declared types', (it.types || []).join(', ') || '—'], ['Specification', spec], ['Recorded quantity', fmtVal(it.qty)], ['Location', loc], ['Reservation', res]]) tbl.appendChild(el('tr', null, el('td', null, k), el('td', { class: 'v' }, v)));
      box.appendChild(tbl);
      box.appendChild(el('h4', null, 'Condition and test history'));
      const ch = (it.condition || []).slice().sort((a, b) => (b.t || 0) - (a.t || 0));
      if (!ch.length) box.appendChild(el('div', { class: 'dim' }, 'No condition reports recorded.'));
      else {
        const t2 = el('table');
        t2.appendChild(el('tr', null, el('th', null, 'Recorded'), el('th', null, 'Result'), el('th', null, 'Source'), el('th', null, 'Note')));
        for (const c of ch) t2.appendChild(el('tr', null, el('td', { class: 'v' }, fmtT(c.t) + (Number.isFinite(c.t) ? ' (' + fmtAge(OPS.clock.t - c.t) + ' ago)' : '')), el('td', { class: 'v' }, fmtVal(c.result)), el('td', { class: 'v dim' }, c.source || '—'), el('td', { class: 'dim' }, c.note || '')));
        box.appendChild(t2);
      }
      box.appendChild(el('div', { class: 'dim', style: 'margin-top:8px; font-size:10.5px' }, 'Inventory record. A recorded test is not a present observation; viewing this record reserves nothing and starts no retrieval.'));
      body.appendChild(box);
      const acc = accessCard(t, it);
      if (acc) body.appendChild(acc);
    };
    const run = () => {
      sel.q = q.value;
      lst.innerHTML = '';
      const rs = safe(() => St.search(q.value.trim()), []) || [];
      if (!rs.length) { lst.appendChild(el('div', { class: 'it dim' }, 'No matching stock records.')); body.innerHTML = ''; return; }
      for (const r of rs.slice(0, 120)) lst.appendChild(el('div', { class: 'it', 'data-id': r.id, 'data-item': '', 'data-opens': '', tabindex: '-1', onclick: () => open(r.id) }, el('div', { class: 'mono' }, r.id), el('div', { class: 'dim', style: 'font-size:10.5px' }, [r.name, r.model, r.category, r.qty !== undefined ? 'qty ' + fmtVal(r.qty) : null].filter(Boolean).join(' · '))));
      open(rs.some((r) => r.id === sel.item) ? sel.item : rs[0].id);
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(q._t); run(); } });
    q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(run, 160); });
    main.appendChild(el('div', { class: 'row', 'data-region': '' }, q, el('button', { class: 'b', onclick: run }, 'Search')));
    main.appendChild(row);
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
    const Sv = OPS.services;
    const node = LOCKER_NODE[String(it.locker || '').toUpperCase()] || null;
    const box = el('div', { class: 'card man' });
    box.appendChild(el('h4', { style: 'margin-top:0' }, 'Route and access readings · current observations'));
    box.appendChild(el('div', { class: 'dim', style: 'font-size:10.5px; margin-bottom:6px' }, 'Separate from the inventory entry above. Readings along the robot retrieval route from the Fabrication Hall robot bay, as observed from this console now.'));
    if (!Sv || !Sv.NODES || !node || !Sv.NODES[node]) {
      box.appendChild(el('div', { class: 'dim' }, 'No route map entry for this location at this console.'));
      if (it.access) box.appendChild(el('div', { class: 'mono', style: 'margin-top:4px' }, 'Inventory service note: ' + it.access));
      return box;
    }
    const legs = node === 'bay.fab' ? [] : routeTo(node, 'bay.fab') || [];
    const N = (id) => (Sv.NODES[id] ? Sv.NODES[id].label : id);
    box.appendChild(el('div', { class: 'mono', style: 'font-size:11px; margin-bottom:6px' }, 'Route (robot route map): ' + [legs.length ? legs[0].from : node, ...legs.map((l) => l.to)].map(N).join(' → ')));
    const tbl = el('table');
    tbl.appendChild(el('tr', null, el('th', null, 'On the way'), el('th', null, 'Reading'), el('th', null, 'Value'), el('th', null, 'Source'), el('th', null, 'Sampled'), el('th', null, 'Quality')));
    const row = (what, field, s, note) => tbl.appendChild(el('tr', null, el('td', null, what), el('td', { class: 'v' }, field), el('td', { class: 'v' }, s ? fmtVal(s.v) : note || '—'), el('td', { class: 'v dim' }, s ? s.src || '—' : '—'), el('td', { class: 'v dim' }, s ? fmtT(s.t) + ' (' + fmtAge(OPS.age(s)) + ')' : '—'), el('td', { class: 'v ' + qualClass(s ? s.quality : 'none') }, s ? s.quality : 'none')));
    const readDev = (what, id, fields) => {
      const dev = OPS.equip.get(id);
      if (!dev) { row(what, id, null, 'not registered'); return; }
      for (const f of fields) { const { s, reach } = readField(t.id, dev, f); row(what, id + '.' + f, s, reach ? 'no reading' : 'no path from this console'); }
    };
    const buses = new Set();
    for (const id of [legs.length ? legs[0].from : node, ...legs.map((l) => l.to)]) { const n = Sv.NODES[id]; if (n && n.bus) buses.add(n.bus); else if (n && Number.isFinite(n.sector)) buses.add('power.bus.s' + (n.sector + 1)); }
    for (const l of legs) {
      if (l.e.boundary) readDev(N(l.e.boundary), l.e.boundary, ['position', 'sealed', 'blocked']);
      if (l.e.kind === 'lift') row(N(l.from) + ' ↔ ' + N(l.to), 'lift car state', null, 'no telemetry registered for this lift');
    }
    for (const b of buses) readDev('supply ' + b.replace('power.bus.', 'bus '), b, ['voltage']);
    box.appendChild(tbl);
    if (it.access) box.appendChild(el('div', { class: 'mono dim', style: 'margin-top:4px; font-size:10.5px' }, 'Inventory service note: ' + it.access));
    box.appendChild(el('div', { class: 'dim', style: 'margin-top:6px; font-size:10.5px' }, 'These readings do not establish that the location is reachable, that the item is present or that a robot can complete a retrieval.'));
    return box;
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
  const NOTICE_CATS = new Set(['notice', 'schedule', 'roster', 'message', 'log']);
  function recordsView(main, t, notices) {
    const sel = S(t.id);
    const key = notices ? 'recN' : 'rec';
    main.innerHTML = '';
    main.appendChild(sectionTitle(notices ? 'Notices, schedules and messages as configured' : 'Station records · through reachable record stores, with provenance'));
    const q = el('input', { type: 'text', placeholder: 'filter', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'data-region': '', 'aria-label': 'Filter records', style: 'width: 260px' });
    q.value = sel[key + 'q'] || '';
    const row = el('div', { class: 'row split', style: 'margin-top: 8px' });
    const lst = el('div', { class: 'lst', style: 'width: 300px; flex: none; max-height: 62vh; overflow: auto', 'data-list': '', 'data-region': '', 'data-keep': key + '-list', 'aria-label': 'Records' });
    const body = el('div', { class: 'grow', style: 'max-height: 64vh; overflow: auto; min-width: 0', tabindex: '0', 'data-detail': '', 'data-scroll': '', 'data-region': '', 'data-k': key + '-detail', 'aria-label': 'Record' });
    row.appendChild(lst); row.appendChild(body);
    const all = recordsAt(t.id, (r) => r.category !== 'config' && !/_CFG$/.test(r.type) && (!notices || NOTICE_CATS.has(r.category) || /NOTICE|SCHEDULE/.test(r.type))).sort((a, b) => ((b.r.provenance || {}).t || 0) - ((a.r.provenance || {}).t || 0));
    const draw = () => {
      sel[key + 'q'] = q.value;
      lst.innerHTML = '';
      const f = q.value.trim().toLowerCase();
      const vis = all.filter((x) => !f || `${x.r.id} ${x.r.type} ${x.r.title} ${x.r.category || ''} ${x.r.location || ''}`.toLowerCase().includes(f));
      if (!vis.length) { lst.appendChild(el('div', { class: 'it dim' }, 'No records available through this console.')); body.innerHTML = ''; return; }
      for (const x of vis) lst.appendChild(el('div', { class: 'it' + (sel[key] === x.r.id ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': key + ':' + x.r.id, tabindex: '-1', onclick: () => { const st = snapFocus(); sel[key] = x.r.id; draw(); restoreFocus(st); } }, el('div', null, x.r.title || x.r.id), el('div', { class: 'dim mono', style: 'font-size:10px' }, `${x.r.category || x.r.type} · ${fmtT((x.r.provenance || {}).t)}${x.ok ? '' : ' · unavailable'}`)));
      const cur = vis.find((x) => x.r.id === sel[key]) || vis[0];
      sel[key] = cur.r.id;
      for (const c of lst.children) c.classList.toggle('on', c.dataset.k === key + ':' + cur.r.id);
      body.innerHTML = '';
      const box = el('div', { class: 'card' });
      const r = cur.r, pv = r.provenance || {};
      box.appendChild(el('h4', { style: 'margin-top:0' }, r.title || r.id));
      const kv = el('table', { class: 'kv' });
      for (const [k, v] of [['Record', r.id + ' · ' + r.type], ['Category', (r.category || '—') + (r.evidence ? ' · evidence' : '')], ['Location', r.location || '—'], ['Source', pv.source || '—'], ['Recorded', fmtT(pv.t) + (Number.isFinite(pv.t) ? ' (' + fmtAge(OPS.clock.t - pv.t) + ' ago)' : '')], ['Note', pv.note || '—'], ['Copies', cur.copies.length ? cur.copies.map((c) => c.store + (cur.live.includes(c) ? ' · read' : ' · no response')).join('\n') : 'local']]) kv.appendChild(el('tr', null, el('td', null, k), el('td', { class: 'v', style: 'white-space: pre-wrap' }, v)));
      box.appendChild(kv);
      if (!cur.ok) box.appendChild(el('div', { class: 'bad mono', style: 'margin-top:8px' }, 'No surviving copy reachable from this console · contents unavailable'));
      else box.appendChild(el('pre', { style: 'margin-top:8px; white-space: pre; overflow-x: auto; border-top: 1px solid rgba(27,33,39,0.1); padding-top: 8px' }, recText(r)));
      body.appendChild(box);
    };
    q.addEventListener('input', () => { draw(); roveAll(); });
    main.appendChild(q);
    main.appendChild(row);
    draw();
  }
  RENDER.records = (main, t, full) => { if (full) recordsView(main, t, false); };
  RENDER.notices = (main, t, full) => { if (full) recordsView(main, t, true); };

  // Note: every view render (click, key or the 1 s live refresh) keeps keyboard focus, caret and list scroll on the same control.
  for (const k of Object.keys(RENDER)) {
    const f = RENDER[k];
    RENDER[k] = (main, t, full) => {
      const st = ui.open && ui.root ? snapFocus() : null;
      f(main, t, full);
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
  function choose(cands, base, label, small, room) {
    const near = (c) => taken.some((q) => Math.abs(q.base - base) < 1 && Math.hypot(wrapD(q.s - c.s), q.y - c.y) < 2.6);
    const fits = (c) => !near(c) && (small ? spotFree(c, base, 0.42, 0.18) : spotFree(c, base));
    if (room) {
      const ok = [];
      const dbg = [];
      for (const c of cands) { if (!fits(c)) { dbg.push([+c.s.toFixed(1), +c.y.toFixed(1), 'blocked']); continue; } const w = walkIn(room, base, c, small); dbg.push([+c.s.toFixed(1), +c.y.toFixed(1), w.ok ? (w.los ? 'los' : 'walk ' + w.len.toFixed(1)) : 'no path']); if (w.ok) ok.push({ c, w }); }
      placeDbg[label] = dbg;
      // Note: prefer a spot seen straight from the door, then a short walk, then any reachable spot.
      // Note: the Operations room's far wall carries the big wall display; keep its console off that wall.
      const okP = label === 'term.ops.main' && ok.some((x) => x.c.n[1] !== -room.inw) ? ok.filter((x) => x.c.n[1] !== -room.inw) : ok;
      const pick = okP.find((x) => x.w.los) || okP.find((x) => x.w.len <= 2.5 * x.w.straight + 4) || okP[0];
      if (pick) return pick.c;
      H.warn('ops-ui: no console spot reachable from the door for ' + label);
    }
    for (const c of cands) if (fits(c)) return c;
    H.warn('ops-ui: no free console spot for ' + label + '; using the first candidate');
    return cands[0] || null;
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
        for (const u of [-28.8, -33.6, -60.5]) cands.push({ s: sP + u, y: -13 + 0.15 + 0.62, n: [0, 1] });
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
      const sp = v3.add([0, 0, 0], pos, v3.scale([0, 0, 0], up, panel ? 1.44 : 1.4));
      v3.add(sp, sp, v3.scale([0, 0, 0], N, panel ? 0.212 : -0.33 + 0.03));
      const standD = panel ? 1.0 : 1.15;
      const stand = [c.s + c.n[0] * standD, c.y + c.n[1] * standD];
      const standPos = H.geo.cyl(stand[0] / R, stand[1], base);
      const toScreen = v3.sub([0, 0, 0], sp, v3.add([0, 0, 0], standPos, v3.scale([0, 0, 0], up, 1.65)));
      const tg = H.geo.tangent(standPos);
      const lookYaw = Math.atan2(toScreen[1], v3.dot(toScreen, tg));
      const lookPitch = Math.asin(Math.max(-1, Math.min(1, v3.dot(v3.normalize([0, 0, 0], toScreen), H.geo.up(standPos)))));
      Object.assign(t, { pos, normal: N, s: c.s, y: c.y, base, screen: sp, stand: standPos, look: [lookYaw, lookPitch] });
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
      OPS.persist.register('ui', {
        save: () => ({ buffers: Object.fromEntries(ui.buffers) }),
        load(d) { ui.buffers = new Map(Object.entries((d && d.buffers) || {})); },
      });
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
      if (now - ui.lastRefresh < 1) return;
      ui.lastRefresh = now;
      updateCwStrip();
      renderView(false);
    },
  });
})();
} catch (e) { __halcyonFileError("87-ops-ui.js", e); } }
