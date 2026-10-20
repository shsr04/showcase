'use strict';
/* ==== 87t-ops-thermal-view.js ==== */
window.__halcyonFile = "87t-ops-thermal-view.js";
{ try {
// Note: G1/G8/G9/H3/H4a: read-only shared view of every registered thermal loop, its controller, replaceable control links and supply dependencies; registry-driven, no loop or fault literals.
(() => {
  const O = H.ops;
  if (!O) { H.error('87t-ops-thermal-view: H.ops core missing'); return; }
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const hasIface = (e, code) => (e.interfaces || []).some((i) => i.code === code);
  const exposuresOf = (e) => [].concat((e.location && e.location.exposure) || [], typeof e.exposure === 'string' ? [e.exposure] : []);
  const FRESH_S = 5;
  const fmtAgeS = (a) => (!Number.isFinite(a) ? 'age unknown' : a < 90 ? Math.round(a) + ' s' : a < 5400 ? Math.round(a / 60) + ' min' : (a / 3600).toFixed(1) + ' h');

  // ------------------------------------------------------------ value text
  const num = (v) => (v && typeof v === 'object' && 'v' in v ? v.v : v);
  const unitOf = (v) => (v && typeof v === 'object' ? v.u || v.unit || '' : '');
  function valText(v) {
    if (v === null || v === undefined) return 'Unknown';
    const n = num(v);
    if (typeof n === 'number') return (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) + (unitOf(v) ? ' ' + unitOf(v) : '');
    return String(n);
  }
  const sampleView = (r) => {
    const s = r && r.sample ? r.sample : null;
    const age = s ? safe(() => O.age(s), null) : null;
    return { reachable: !!(r && r.reachable), has: !!s, text: s ? valText(s.v) : null, v: s ? num(s.v) : null, unit: s ? unitOf(s.v) : '', t: s ? s.t : null, age, src: s ? s.src || null : null, quality: s ? s.quality || 'none' : 'none', fresh: !!(s && s.quality === 'good' && Number.isFinite(age) && age <= FRESH_S) };
  };

  // ------------------------------------------------------------ declared structure
  function slotMods() { return O.equip.list((e) => e.kind === 'module').map((e) => ({ id: e.id, slot: safe(() => e.impl.inspect().slot, null) })); }
  function routeOf(def) {
    const r = O.services && O.services.serviceRoute ? safe(() => O.services.serviceRoute(null, def.site), null) : null;
    return r ? { robot: r.robot, reached: !!r.path, boundaries: r.edges.map((e) => e.boundary).filter(Boolean) } : { robot: null, reached: false, boundaries: [] };
  }
  // Note: loops come from THM_LOOP registrations; members from the declared assembly (relations) and id-prefixed sub-devices; links from slots naming the controller.
  // Note: the declared structure is cached for 30 s of world time and rebuilt when equipment or module placement changes; routes can change only slowly (gates).
  const cache = { t: -Infinity, key: '', value: null };
  function index() {
    const all = O.equip.list((e) => !e.control);
    const mods = slotMods();
    const key = all.length + '|' + mods.map((m) => m.id + ':' + m.slot).join(',');
    if (cache.value && cache.key === key && O.clock.t - cache.t < 30 && O.clock.t >= cache.t) return cache.value;
    const value = buildIndex(all, mods);
    cache.t = O.clock.t; cache.key = key; cache.value = value;
    return value;
  }
  function buildIndex(all, mods) {
    const lc = O.power && O.power.loadCircuits ? safe(() => O.power.loadCircuits(), {}) : {};
    const SL = (O.services && O.services.SLOTS) || {};
    const loops = [];
    for (const l of all.filter((e) => hasIface(e, 'THM_LOOP'))) {
      const rel = l.relations || {}, cid = rel.controller || null;
      const members = new Set([l.id].concat(rel.members || []));
      for (const e of all) if (e.id.startsWith(l.id + '.') || (cid && e.id.startsWith(cid + '.'))) members.add(e.id);
      const links = Object.entries(SL).filter(([, s]) => cid && s.controller === cid).map(([sid, def]) => ({ slot: sid, def, route: routeOf(def) }));
      for (const k of links) { members.add(k.slot); for (const m of mods) if (m.slot === k.slot) members.add(m.id); }
      loops.push({ id: l.id, dev: l, controller: cid, members, links });
    }
    return { lc, loops, all, mods };
  }
  const loopKey = (l) => { const m = /^Loop\s+(\S+)/.exec(l.dev.label || ''); return m ? m[1] : l.id.replace(/^.*[._]/, '').toUpperCase(); };

  // Note: loops associated with any device, zone, breaker, conductor or circuit id; every match names why.
  function relatedLoops(id, idx) {
    idx = idx || index();
    const out = new Map();
    const add = (L, why) => { if (!out.has(L.id)) out.set(L.id, { loop: L.id, via: [] }); const o = out.get(L.id); if (!o.via.includes(why)) o.via.push(why); };
    for (const L of idx.loops) if (L.members.has(id)) add(L, 'member of ' + L.id);
    if (/^ext\./.test(id)) for (const L of idx.loops) for (const e of idx.all) if (L.members.has(e.id) && exposuresOf(e).includes(id)) add(L, e.id + ' is exposed in ' + id);
    const circuit = O.power && O.power.circuitOf ? safe(() => O.power.circuitOf(id), null) : null;
    if (circuit) {
      const onCircuit = Object.keys(idx.lc).filter((x) => idx.lc[x] === circuit);
      for (const L of idx.loops) {
        for (const x of onCircuit) if (L.members.has(x)) add(L, x + ' is supplied by ' + circuit);
        for (const k of L.links) for (const b of k.route.boundaries) if (onCircuit.some((x) => x.startsWith(b + '_'))) add(L, 'service route to ' + k.slot + ' passes ' + b + ', supplied by ' + circuit);
      }
    }
    return [...out.values()];
  }

  // ------------------------------------------------------------ parsing of installed bindings
  function parseBinding(text) {
    const lines = String(text || '').split(/\r?\n/);
    const o = { control: null, event: null, proc: null, operands: [], repeat: null };
    let inRun = false;
    for (const ln of lines) {
      let m;
      if ((m = /^\s*ON\s+(\S+)\s+(\S+)/.exec(ln))) { o.control = m[1]; o.event = m[2]; inRun = false; }
      else if ((m = /^\s*RUN\s+(\S+)/.exec(ln))) { o.proc = m[1]; inRun = true; }
      else if ((m = /^\s*REPEAT\s+(\S+)/.exec(ln))) { o.repeat = m[1]; inRun = false; }
      else if (inRun && (m = /^\s+(\w+)\s*=\s*(.+?)\s*$/.exec(ln))) o.operands.push([m[1], m[2]]);
    }
    return o;
  }
  // Note: installed source is re-read only when the program list reports a new active revision (prog.get is comparatively heavy).
  let revs = new Map();
  const memo = new Map();
  function refreshRevs() { revs = new Map((safe(() => O.prog.list(), []) || []).map((p) => [p.id, p.activeRev])); }
  function cached(id, fn) { const rev = revs.get(id.replace(/^text:/, '')); const m = memo.get(id); if (m && m.rev === rev) return m.v; const v = fn(); memo.set(id, { rev, v }); return v; }
  function bindingInfo(id) {
    if (!id) return null;
    return cached(id, () => {
      const p = safe(() => O.prog.get(id), null);
      if (!p || !p.active) return null;
      const b = parseBinding(p.active.text);
      return { id, rev: p.active.rev, control: b.control, proc: b.proc, repeat: b.repeat, operands: b.operands };
    });
  }
  function procDefault(proc, name) {
    if (!proc) return null;
    const text = cached('text:' + proc, () => { const p = safe(() => O.prog.get(proc), null); return p && p.active ? p.active.text || '' : null; });
    if (text === null) return null;
    const m = new RegExp('^\\s*' + name + '\\s*:[^=]*=\\s*(.+?)\\s*$', 'm').exec(text);
    return m ? m[1] : null;
  }
  const controlInfo = (id) => { const c = id ? safe(() => O.controls.get(id), null) : null; return c ? { id, legend: c.legend || id, label: c.label || id, room: c.location && c.location.room || null, station: c.station || null, progTerminal: c.progTerminal || null } : { id, legend: id, label: id, room: null, station: null, progTerminal: null }; };

  // ------------------------------------------------------------ entries
  // Note: last good sample per terminal/device/field; once the path is lost it shows as stale (Last sample), never as current or absent.
  const lastSeen = new Map();
  function observe(term, id, field) {
    const r = safe(() => O.equip.observe(id, field, { terminal: term }), null);
    const key = term + '|' + id + '|' + field;
    if (r && r.reachable && r.sample && r.sample.quality !== 'none') {
      lastSeen.set(key, { v: r.sample.v, t: r.sample.t, src: r.sample.src });
      if (lastSeen.size > 600) lastSeen.delete(lastSeen.keys().next().value);
      return sampleView(r);
    }
    const last = lastSeen.get(key) || null;
    if (last && !(r && r.sample)) return sampleView({ reachable: !!(r && r.reachable), sample: Object.assign({}, last, { quality: 'stale' }) });
    return sampleView(r);
  }
  const linkName = (key, k) => 'Loop ' + key + (k.def.role === 'main' ? ' main link' : k.def.role === 'backup' ? ' backup link' : ' link');
  let opsNow = null;
  function lastOp(pred) { const l = (opsNow || []).filter(pred); return l.length ? l[l.length - 1] : null; }
  const opView = (o) => (o ? { id: o.id, member: o.member, status: o.status, created: o.created, updated: o.updated, code: o.error && o.error.code || null, detail: o.error && o.error.detail || o.note || null, run: o.origin && o.origin.run || null, program: o.origin && o.origin.program || null, event: o.origin && o.origin.event || null, args: o.args ? { target: o.args.target || null, replacement: o.args.replacement || null } : null } : null);

  function boundarySupply(term, bid, idx) {
    const loads = Object.keys(idx.lc).filter((x) => x.startsWith(bid + '_'));
    const circuits = [...new Set(loads.map((x) => idx.lc[x]))];
    const cables = O.power && O.power.cables ? safe(() => O.power.cables(), {}) : {};
    const be = O.equip.get(bid);
    return {
      boundary: bid, label: be ? be.label : bid,
      circuits: circuits.map((c) => {
        const info = safe(() => O.power.circuit(c), null) || {};
        const feeder = info.feeder || null;
        const cable = Object.keys(cables).find((k) => cables[k] === c) || null;
        const fe = feeder ? O.equip.get(feeder) : null;
        const ctl = feeder ? controlInfo(feeder + '.close_button') : null;
        return {
          circuit: c, live: !!info.live, bus: info.bus || null,
          busState: info.bus ? observe(term, 'power.bus.' + info.bus, 'energised') : null,
          feeder, feederLabel: fe ? fe.label : feeder, feederState: feeder ? observe(term, feeder, 'state') : null, feederTrips: feeder ? observe(term, feeder, 'trip_count') : null,
          feederRoom: fe && fe.location ? fe.location.area : null, closeControl: ctl && O.controls.get(ctl.id) ? ctl : null,
          cable, cableFault: cable ? observe(term, cable, 'fault') : null, cableInsulation: cable ? observe(term, cable, 'insulation') : null,
          linkSlotsOnCircuit: [],
        };
      }),
    };
  }

  function lastCheckOf(slot) {
    const r = safe(() => O.services.linkRecord(slot), null);
    if (!r) return null;
    return { kind: 'record', module: r.module, installedAt: r.install ? r.install.t : r.installedAt, installEvent: r.install ? r.install.event : null, check: r.lastCheck, text: r.lastCheck ? 'Recorded connection check: ' + r.lastCheck.result + ' (' + r.lastCheck.source + ')' : 'No connection check on record for the installed module' };
  }

  function loopEntry(L, term, idx, active) {
    const key = loopKey(L);
    const flow = observe(term, L.id, 'flow'), outlet = observe(term, L.id, 'outlet_temperature'), inlet = observe(term, L.id, 'inlet_temperature');
    const path = L.controller ? observe(term, L.controller, 'link_status') : null;
    const ce = L.controller ? O.equip.get(L.controller) : null;
    const restore = lastOp((o) => L.controller && o.device === L.controller && o.member === 'restore_configuration');
    const restoreRun = restore && restore.origin && restore.origin.run ? safe(() => O.runs.get(restore.origin.run), null) : null;
    const state = path && path.has ? path.text : null;
    const links = L.links.map((k) => {
      const mods = idx.mods.filter((m) => m.slot === k.slot);
      const mid = mods.length ? mods[mods.length - 1].id : null;
      const me = mid ? O.equip.get(mid) : null;
      const mi = me ? safe(() => me.impl.inspect(), null) : null;
      const sl = O.equip.get(k.slot);
      const ctl = controlInfo(k.def.repairControl);
      const bnd = bindingInfo(k.def.repairBinding);
      const spareOp = bnd ? (bnd.operands.find((x) => x[0] === 'spare') || [])[1] || null : null;
      const spareDefault = bnd ? procDefault(bnd.proc, 'spare') : null;
      const spareItem = spareOp ? safe(() => O.stores.item(spareOp), null) : null;
      const rep = lastOp((o) => o.member === 'replace_module' && o.args && o.args.target === k.slot);
      let observed;
      if (path && path.has && path.reachable && path.quality === 'good' && state === 'up') observed = { state: 'Passing', text: 'Passing traffic: controller reply reports link_status up', src: path.src, t: path.t, quality: path.quality };
      else if (path && path.has && path.reachable && path.quality === 'good' && state === 'degraded') observed = { state: 'Unknown', text: L.links.length > 1 ? 'Controller reports one of its links unusable; which one is not reported' : 'Controller reports its link unusable', src: path.src, t: path.t, quality: path.quality };
      else observed = { state: 'Unknown', text: 'Unknown: no controller reply from this terminal and no inspection of this link', src: null, t: null, quality: 'none' };
      return {
        slot: k.slot, name: linkName(key, k), role: k.def.role || 'link', room: k.def.room, site: k.def.site, serves: k.def.serves,
        recorded: { module: mid, model: mi && mi.spec ? mi.spec : (me ? me.label : null), accepts: sl && sl.impl && sl.impl.inspect ? safe(() => sl.impl.inspect().accepts, null) : null },
        observed, control: ctl, binding: bnd, spare: spareOp ? { id: spareOp, procedureDefault: spareDefault, overridesDefault: !!(spareDefault && spareDefault !== spareOp), item: spareItem ? { qty: spareItem.qty, available: spareItem.available, location: spareItem.location, lastTest: spareItem.lastTest || spareItem.lastCondition || null } : null } : null,
        route: k.route, lastReplace: opView(rep),
        // Note: recorded installation and connection check of the installed module; a record, not an observation, and separate from controller reachability.
        lastCheck: lastCheckOf(k.slot),
        failedRetrieval: rep && rep.error && rep.error.code === 'E-STO-0303' ? { requested: rep.args && rep.args.replacement, detail: rep.error.detail || null, code: 'E-STO-0303', recordedNow: spareItem ? spareItem.qty : null, op: rep.id } : null,
      };
    });
    // Note: supply dependency of the service route of each link: boundaries it passes and their circuit chain.
    const supply = [];
    const seenB = new Set();
    for (const k of L.links) for (const b of k.route.boundaries) if (!seenB.has(b)) { seenB.add(b); const s = boundarySupply(term, b, idx); s.serves = L.links.filter((x) => x.route.boundaries.includes(b)).map((x) => x.slot); for (const c of s.circuits) c.linkSlotsOnCircuit = s.serves.filter((sl) => idx.lc[sl] === c.circuit); supply.push(s); }
    // Note: unresolved C&W conditions that the registry associates with this loop.
    const faults = [];
    for (const a of active) {
      const ids = [a.src].concat((String(a.title || '').match(/ext\.[a-z0-9.]+/g) || [])).filter(Boolean);
      const why = [];
      for (const id of ids) { const r = relatedLoops(id, idx).find((x) => x.loop === L.id); if (r) why.push(...r.via); }
      if (why.length) faults.push({ id: a.id, cls: a.cls, code: a.code, title: a.title, acked: !!a.acked, cond: !!a.cond, t: a.t, src: a.src, why: [...new Set(why)] });
    }
    const silent = !(path && path.reachable && path.has && path.quality === 'good');
    const diagnosis = [];
    diagnosis.push(silent ? (ce ? ce.label : L.controller) + ' does not answer link_status from this terminal' + (path && path.has ? ' (last sample: ' + path.text + ', ' + fmtAgeS(path.age) + ' old).' : '.') : (ce ? ce.label : L.controller) + ' answers: link_status ' + state + ' (' + (path.quality === 'good' ? 'current' : 'last sample') + ').');
    if (flow.has && outlet.has) diagnosis.push((flow.fresh && outlet.fresh ? 'Loop sensors report now: ' : 'Last loop samples: ') + 'flow ' + flow.text + ', outlet ' + outlet.text + ' (' + (flow.quality) + ', age ' + Math.round(flow.age || 0) + ' s).');
    else diagnosis.push('No loop sensor samples reach this terminal.');
    if (silent && flow.fresh && outlet.fresh) diagnosis.push('Sensors reporting while the controller is silent shows a problem on the controller path: its links, supply or the controller itself. It does not show which, and does not show the loop is regulating.');
    else if (silent) diagnosis.push('Neither a controller reply nor fresh loop samples are available here; nothing is established about the loop or the controller path.');
    else if (flow.fresh && outlet.fresh) diagnosis.push('Controller and loop sensors both answer.');
    const restoration = restore ? { op: opView(restore), run: restoreRun ? { id: restoreRun.id, status: restoreRun.status, program: restoreRun.program || null, rev: restoreRun.rev || null } : null } : null;
    return {
      loop: L.id, key, label: L.dev.label, room: L.dev.location && L.dev.location.room || null, docTerminal: L.dev.docTerminal || null,
      controller: L.controller ? { id: L.controller, label: ce ? ce.label : L.controller, room: ce && ce.location ? ce.location.room : null } : null,
      controllerPath: path, samples: { flow, outlet, inlet }, links,
      relation: L.links.length > 1 ? 'Either link provides controller access; both provide redundancy.' : L.links.length === 1 ? 'This link is the only service link of the controller; there is no backup link.' : 'No replaceable service link is registered for this controller.',
      restoration, supply, faults, diagnosis,
      state: faults.length ? 'attention' : silent ? 'no controller reply' : 'responding',
    };
  }

  const fabCache = { sig: null, rows: null };
  function fabricateRows() {
    const J = (O.services && O.services.FAB_JOBS) || {};
    const sig = [...revs].filter(([id]) => /^bind\./.test(id)).map(([id, r]) => id + ':' + r).join();
    if (fabCache.sig === sig && fabCache.rows) return fabCache.rows;
    const rows = [];
    for (const [id, j] of Object.entries(J)) {
      if (!j.out || !/CTL_LINK/.test(String(j.out.type || ''))) continue;
      const progs = safe(() => O.prog.list(), []) || [];
      let b = null;
      for (const p of progs) { if (p.kind !== 'binding') continue; const bi = bindingInfo(p.id); if (bi && bi.operands.some((x) => x[0] === 'job' && x[1] === id)) { b = bi; break; } }
      rows.push({ job: id, title: j.title, minutes: j.minutes, control: b ? controlInfo(b.control) : null, binding: b, note: 'Producing a module does not install it; replacing a link module is a separate job.' });
    }
    fabCache.sig = sig; fabCache.rows = rows;
    return rows;
  }

  // ------------------------------------------------------------ public read API
  function summary(termId) {
    const term = termId || 'term.ops.main';
    const idx = index();
    opsNow = safe(() => O.op.list(), []) || [];
    refreshRevs();
    const active = safe(() => O.cw.active(), []) || [];
    const loops = idx.loops.map((L) => loopEntry(L, term, idx, active)).sort((a, b) => (b.faults.length - a.faults.length) || (a.key < b.key ? -1 : 1));
    return { at: O.clock.t, terminal: term, loops, fabricate: fabricateRows() };
  }
  function get(deviceId, termId) {
    const term = termId || 'term.ops.main';
    const idx = index();
    const m = relatedLoops(deviceId, idx);
    if (!m.length) return null;
    opsNow = safe(() => O.op.list(), []) || [];
    refreshRevs();
    const active = safe(() => O.cw.active(), []) || [];
    return { device: deviceId, matches: m, entries: m.map((x) => loopEntry(idx.loops.find((L) => L.id === x.loop), term, idx, active)) };
  }
  // Note: independent measurements related to a device (87b relation provider): the loop's flow and outlet temperature.
  function measurementsFor(deviceId) {
    const rows = [];
    for (const m of relatedLoops(deviceId)) for (const f of ['flow', 'outlet_temperature']) rows.push({ device: m.loop, field: f });
    return rows.length ? rows : null;
  }
  O.thermview = { summary, get, measurementsFor, relatedLoops: (id) => relatedLoops(id) };
  if (O.faults && typeof O.faults.addRelation === 'function') O.faults.addRelation(measurementsFor);

  // ------------------------------------------------------------ terminal rendering (main thread only)
  if (typeof document === 'undefined') return;
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v === null || v === undefined || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) n.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    return n;
  }
  const fmtT = (t) => (Number.isFinite(t) ? safe(() => O.clock.fmt(t), String(t)) : '—');
  const NB = '\u00a0';
  const ageText = (a) => (!Number.isFinite(a) ? '—' : a < 1 ? 'now' : a < 90 ? Math.round(a) + NB + 's' : a < 5400 ? Math.round(a / 60) + NB + 'min' : (a / 3600).toFixed(1) + NB + 'h');
  // Note: G20: every block below is OPS.grid rows (lead = muted label, body, trail = muted age/quality); status reads as words, the state word of a row that needs the player is strong=attention.
  const G = () => O.grid;
  function sampleRow(label, s) {
    const has = !!(s && s.has);
    const body = has ? `${s.text} · ${s.src || 'source not reported'} · ${fmtT(s.t)}` : 'Unknown' + (s && s.reachable === false ? ' · no path from this terminal' : '');
    const rest = ageText(s && s.age) + ' · ' + (s && s.quality);
    if (!has) return G().row(label, body, s ? s.quality : 'none', { strong: 'attention', cell: 'trail' });
    return G().row(label, body, s.fresh ? rest : [G().strong('attention', 'Last sample'), ' · ' + rest]);
  }
  function sampleRows(e) {
    return [sampleRow('Controller · link_status', e.controllerPath), sampleRow('Loop · flow', e.samples.flow), sampleRow('Loop · outlet temperature', e.samples.outlet), sampleRow('Loop · inlet temperature', e.samples.inlet)];
  }
  function restorationRows(e) {
    if (!e.restoration) return [G().row('Restoration', 'Configuration restoration: none reported for this controller.', null, { muted: 'body' })];
    const o = e.restoration.op, r = e.restoration.run;
    const tail = `${o.code ? ' · ' + o.code : ''}${o.detail ? ' · ' + o.detail : ''}`;
    return [G().row('Restoration', o.code ? ['Configuration restoration: ' + o.id + ' ', G().strong('attention', String(o.status)), tail] : `Configuration restoration: ${o.id} ${o.status}${tail}`, fmtT(o.updated)),
      r ? G().row('', `Run ${r.id}${r.program ? ' · ' + r.program : ''}`, r.status, { indent: 1 }) : null];
  }
  function supplyRows(e) {
    const out = [];
    for (const s of e.supply) for (const c of s.circuits) out.push(el('div', { 'data-supply': c.circuit },
      G().sub(`Service route supply · ${s.label || s.boundary}`),
      G().row('Route', `The service route to ${s.serves.join(' and ')} passes ${s.label || s.boundary}, supplied by circuit ${c.circuit}.`, null),
      G().row('Bus', `Bus ${c.bus || '—'} energised: ${c.busState && c.busState.has ? c.busState.text : 'Unknown'}`, null),
      G().row('Breaker', [`Breaker ${c.feeder}: `, c.feederState && c.feederState.has && /^closed$/i.test(String(c.feederState.text)) ? 'closed' : G().strong('attention', c.feederState && c.feederState.has ? String(c.feederState.text) : 'Unknown')], c.feederTrips && c.feederTrips.has ? `trips ${Math.round(c.feederTrips.v)}` : null),
      c.cable ? G().row('Conductor', `Conductor ${c.cable}: fault ${c.cableFault && c.cableFault.has ? c.cableFault.text : 'Unknown'} · insulation ${c.cableInsulation && c.cableInsulation.has ? c.cableInsulation.text : 'Unknown'}`, null) : null,
      c.closeControl ? G().row('Control', [`Physical CLOSE handle: ${c.closeControl.legend} · ${c.closeControl.room || 'location unavailable'}${c.feederRoom ? ' · breaker in ' + c.feederRoom : ''}`], null) : null,
      G().note('Check the conductor fault and supply before closing. A persisting fault trips the breaker again; it never recloses by itself. Closing restores power for the door only; it does not repair a link module or the controller path.')));
    return out;
  }
  function linkRows(e) {
    const out = [G().row('Links', e.relation, null)];
    for (const k of e.links) {
      const bd = k.binding ? `${k.binding.id} r${k.binding.rev} · ${k.binding.operands.map((x) => x[0] + ' = ' + x[1]).join(' · ')}` : 'No installed binding';
      const sp = k.spare ? [`Spare ${k.spare.id} (record: ${k.spare.item ? 'quantity ' + k.spare.item.qty + ', ' + (k.spare.item.lastTest ? k.spare.item.lastTest.result + ' ' + (k.spare.item.lastTest.when || '') : 'no test recorded') : 'no inventory record'})`, k.spare.overridesDefault ? 'The binding overrides the procedure default ' + k.spare.procedureDefault + '.' : null] : [];
      out.push(el('div', { 'data-link': k.slot },
        G().row(k.room || '', k.name, k.slot),
        G().row('Condition', k.observed.text, k.observed.state, k.observed.state === 'Passing' ? { indent: 1 } : { indent: 1, strong: 'attention', cell: 'trail' }),
        G().row('Recorded module', k.recorded.module ? `${k.recorded.module} · ${k.recorded.model || ''} · recorded configuration, not a current observation` : 'No module recorded', null, { indent: 1 }),
        G().row('Physical control', k.control.legend, k.control.room || 'location unavailable', { indent: 1 }),
        G().row('Binding', bd, null, { indent: 1 }),
        sp.filter(Boolean).map((x) => G().row('', x, null, { indent: 1 })),
        k.failedRetrieval ? G().row('Failed retrieval', `${k.failedRetrieval.code}: requested ${k.failedRetrieval.requested}; ${k.failedRetrieval.detail || ''} Record now shows quantity ${k.failedRetrieval.recordedNow}.`, null, { indent: 1 }) : null,
        k.lastReplace ? G().row('Last replacement', `${k.lastReplace.id}: ${k.lastReplace.status}${k.lastReplace.code ? ' · ' + k.lastReplace.code : ''}`, null, { indent: 1 }) : null,
        k.lastCheck ? G().row('Connection check', k.lastCheck.text, null, { indent: 1 }) : null));
    }
    return out;
  }
  function loopBlock(e, opts, openMap) {
    const rows = [
      e.diagnosis.map((d, i) => G().row(i ? '' : 'Diagnosis', d, null)),
      e.faults.map((f) => G().row('Condition', `${f.cls || 'condition'} · ${f.title} · ${f.cond ? 'condition present' : 'event report'} · why: ${f.why.join('; ')}`, f.acked ? 'Acknowledged' : 'Not acknowledged', f.acked ? {} : { strong: 'attention', cell: 'trail' })),
      sampleRows(e),
      restorationRows(e),
      opts.view !== 'links' ? supplyRows(e) : null,
      opts.view !== 'diagnosis' ? linkRows(e) : null,
    ];
    const open = openMap.has(e.loop) ? openMap.get(e.loop) : e.faults.length > 0;
    // Note: a disclosure panel: the summary is the title row, the rows below stay in the DOM while closed.
    return el('details', { class: 'og-pn' + (e.faults.length ? ' acc' : ''), 'data-loop': e.loop, open: open ? true : null, ontoggle: (ev) => openMap.set(e.loop, ev.target.open) },
      el('summary', { class: 'og-row full' }, G().strong('title', e.label), ` · ${e.state}` + (e.docTerminal ? ' · manual at ' + e.docTerminal : '') + (e.room ? ' · ' + e.room : '')), rows);
  }
  function fabricateBlock(sum) {
    const rows = sum.fabricate.map((f) => el('div', { 'data-fab': f.job },
      G().row(f.minutes + NB + 'min', f.title, null),
      G().row('Physical control', f.control ? f.control.legend : 'No control', f.control && f.control.room || null, { indent: 1 }),
      G().row('Binding', f.binding ? f.binding.id + ' r' + f.binding.rev + ' · ' + f.binding.operands.map((x) => x[0] + ' = ' + x[1]).join(' · ') : '—', null, { indent: 1 }),
      G().note(f.note)));
    return G().panel('Fabricate CL-2 module', rows);
  }
  // Note: self-refreshing view of OPS.thermview.summary for one terminal; patches at most once a second, only while attached; opts.view 'diagnosis' | 'links' | 'all'.
  function mount(termId, opts) {
    opts = opts || {};
    const openMap = new Map();
    const box = el('div', { class: 'og-stack', 'data-thermal-view': opts.view || 'all' });
    let sig = null, seen = false, ticks = 0;
    const draw = () => {
      const sum = safe(() => O.thermview.summary(termId), null);
      if (!sum) { if (sig !== 'none') { sig = 'none'; box.replaceChildren(G().panel(null, [G().note('Thermal loop state is unavailable.')])); } return; }
      const next = JSON.stringify(sum, (k, v) => (k === 'at' ? undefined : v));
      if (next === sig) return;
      sig = next;
      const parts = [];
      if (opts.view !== 'links') parts.push(G().panel(null, [G().note(`Observed from ${termId} · ${fmtT(sum.at)}. A silent controller is shown as Unknown, not as a stored status.`)]));
      for (const e of sum.loops) parts.push(loopBlock(e, opts, openMap));
      if (opts.view !== 'diagnosis') parts.push(fabricateBlock(sum));
      box.replaceChildren(...parts.filter(Boolean));
      // Note: this view redraws outside the terminal render wrapper, so it prints its own refs and text pass.
      if (G().linkify) G().linkify(box);
      if (G().polish) G().polish(box);
    };
    draw();
    const timer = setInterval(() => {
      if (box.isConnected) seen = true; else if (seen || ++ticks > 5) { clearInterval(timer); return; }
      if (box.isConnected) safe(draw);
    }, 1000);
    return box;
  }
  // Note: compact panels for one device (fault detail): a thermview.get result (or a device id plus opts.terminal) renders the loops associated with it; null when none.
  function deviceCard(src, opts) {
    const g = typeof src === 'string' ? safe(() => O.thermview.get(src, opts && opts.terminal), null) : src;
    if (!g || !Array.isArray(g.entries) || !g.entries.length) return null;
    return el('div', { class: 'og-stack' }, g.entries.map((e) => {
      const m = (g.matches || []).find((x) => x.loop === e.loop);
      const pn = G().panel(e.label, [m ? G().note(m.via.join('; ')) : null, e.diagnosis.map((d, i) => G().row(i ? '' : 'Diagnosis', d, null)), sampleRows(e)]);
      pn.setAttribute('data-thermal-device', e.loop);
      return pn;
    }));
  }
  H.opsThermalUi = { mount, deviceCard };
})();
} catch (e) { __halcyonFileError("87t-ops-thermal-view.js", e); } }
