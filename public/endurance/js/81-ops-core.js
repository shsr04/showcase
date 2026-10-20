'use strict';
/* ==== 81-ops-core.js ==== */
window.__halcyonFile = "81-ops-core.js";
{ try {
// Note: H.ops core: world clock, fixed tick phases, entities, equipment, network reachability, interface catalogue, records, manuals, diagnostics, operations, telemetry, dispatch, terminals, run state and the persistence registry (OPS-CONTRACT.md).
H.ops = (() => {
  // Note: SCHEMA 2 = signage-numbered sector and gate ids (RENUMBER); 88-ops-save.js migrates schema-1 saves.
  const ops = { VERSION: 1, SCHEMA: 2 };

  // ------------------------------------------------------------ quantities
  // Note: every dimension stores values in its base unit; `units` maps a display unit to base-unit factor (TEMPERATURE uses offsets).
  const DIMS = {
    DURATION: { base: 's', units: { s: 1, min: 60, h: 3600, d: 86400 } },
    PRESSURE: { base: 'kPa', units: { kPa: 1, Pa: 0.001, bar: 100 } },
    TEMPERATURE: { base: 'degC', units: { degC: 1, K: 1 }, offset: { degC: 0, K: -273.15 } },
    FLOW: { base: 'L/s', units: { 'L/s': 1, 'L/min': 1 / 60, 'm3/h': 1000 / 3600 } },
    POWER: { base: 'kW', units: { W: 0.001, kW: 1, MW: 1000 } },
    ENERGY: { base: 'kWh', units: { kWh: 1, MWh: 1000, MJ: 1 / 3.6 } },
    MASS: { base: 'kg', units: { g: 0.001, kg: 1, t: 1000 } },
    VOLUME: { base: 'L', units: { L: 1, m3: 1000 } },
    LENGTH: { base: 'm', units: { mm: 0.001, m: 1, km: 1000 } },
    SPEED: { base: 'm/s', units: { 'm/s': 1, 'km/s': 1000 } },
    ACCEL: { base: 'm/s2', units: { 'm/s2': 1 } },
    ANGLE: { base: 'deg', units: { deg: 1, rad: 180 / Math.PI } },
    RATE: { base: 'deg/s', units: { 'deg/s': 1 } },
    FORCE: { base: 'N', units: { N: 1, kN: 1000 } },
    FRACTION: { base: '%', units: { '%': 1 } },
    DOSE_RATE: { base: 'uSv/h', units: { 'uSv/h': 1, 'mSv/h': 1000 } },
    DOSE: { base: 'mSv', units: { mSv: 1, Sv: 1000, uSv: 0.001 } },
    ILLUMINANCE: { base: 'lx', units: { lx: 1, klx: 1000 } },
    DATA: { base: 'MB', units: { MB: 1, GB: 1000, TB: 1e6 } },
    DATARATE: { base: 'Mbit/s', units: { 'kbit/s': 0.001, 'Mbit/s': 1 } },
    FREQUENCY: { base: 'Hz', units: { Hz: 1, kHz: 1000, MHz: 1e6, GHz: 1e9 } },
    CURRENT: { base: 'A', units: { A: 1, kA: 1000 } },
    VOLTAGE: { base: 'V', units: { V: 1, kV: 1000 } },
  };
  const UNIT_DIM = {};
  for (const d of Object.keys(DIMS)) for (const u of Object.keys(DIMS[d].units)) if (!UNIT_DIM[u]) UNIT_DIM[u] = d;
  ops.DIMS = DIMS;
  ops.unitDim = (u) => UNIT_DIM[u] || null;
  // Note: a quantity is {q: dimension, v: value in base unit, u: display unit}; never a bare number once typed.
  ops.qty = (dim, value, unit) => {
    const D = DIMS[dim];
    if (!D) throw new Error('unknown dimension ' + dim);
    const u = unit || D.base;
    if (!(u in D.units)) throw new Error(`unit ${u} is not a ${dim} unit`);
    const off = D.offset ? D.offset[u] || 0 : 0;
    return { q: dim, v: (value + off) * D.units[u], u };
  };
  ops.qtyIn = (q, unit) => {
    const D = DIMS[q.q];
    const u = unit || q.u || D.base;
    const off = D.offset ? D.offset[u] || 0 : 0;
    return q.v / D.units[u] - off;
  };
  ops.isQty = (x) => !!(x && typeof x === 'object' && typeof x.q === 'string' && typeof x.v === 'number' && DIMS[x.q]);
  const trimNum = (x) => {
    if (!Number.isFinite(x)) return String(x);
    const a = Math.abs(x);
    const s = a >= 1000 || a === 0 ? x.toFixed(0) : a >= 100 ? x.toFixed(1) : a >= 1 ? x.toFixed(2) : x.toPrecision(3);
    return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  };
  ops.fmtNum = trimNum;
  // Note: V-029: number and unit are joined by U+00A0 so a quantity never wraps between them; qtyParse accepts \s, which includes it.
  ops.qtyFormat = (q, unit) => (q ? trimNum(ops.qtyIn(q, unit)) + '\u00a0' + (unit || q.u || DIMS[q.q].base) : '—');
  // Note: parses "90 s", "20 min", "-5 degC"; returns null if the text is not a quantity (or not of dim when given).
  ops.qtyParse = (text, dim) => {
    const m = /^\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?)\s*([A-Za-z%/0-9]+)\s*$/.exec(String(text));
    if (!m) return null;
    const d = UNIT_DIM[m[2]];
    if (!d || (dim && d !== dim)) return null;
    return ops.qty(d, parseFloat(m[1]), m[2]);
  };

  // ------------------------------------------------------------ rng (mulberry32, state saved)
  ops.rng = (() => {
    let s = 0x9e3779b9 >>> 0;
    const r = {
      seed(x) { s = (x >>> 0) || 1; },
      state: () => s,
      setState(x) { s = x >>> 0; },
      next() {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      range: (a, b) => a + (b - a) * r.next(),
      pick: (arr) => arr[Math.floor(r.next() * arr.length) % arr.length],
    };
    return r;
  })();

  // ------------------------------------------------------------ world clock and tick phases
  // Note: one elapsed world-time basis; t = world seconds since the run epoch (1 s play = 1 s station). The ship day is 24 h.
  const clock = {
    // Note: the clock boots at the former D214 10:00:00 epoch (t = -H.C.RUN_EPOCH_SHIFT_S); fresh worlds are pre-rolled silently to t=0 (E-005).
    t: -H.C.RUN_EPOCH_SHIFT_S,
    DT: 0.25,
    acc: 0,
    tick: 0,
    // Note: the run epoch is D214 10:04:59 (10:00 + H.C.RUN_EPOCH_SHIFT_S); the opening debris event at world t=1 reads 10:05:00 and control starts at t=2, 10:05:01.
    epochHour: 10 + H.C.RUN_EPOCH_SHIFT_S / 3600,
    epochDay: 214,
    shipHour() { return (((this.epochHour + this.t / 3600) % 24) + 24) % 24; },
    dayIndex() { return this.epochDay + Math.floor((this.epochHour * 3600 + this.t) / 86400); },
    fmt(t) {
      const tt = t === undefined ? this.t : t;
      const h = ((this.epochHour + tt / 3600) % 24 + 24) % 24;
      const day = this.epochDay + Math.floor((this.epochHour * 3600 + tt) / 86400);
      const m = Math.floor(h * 60 + 1e-6) % 1440;
      return 'D' + day + ' ' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':' + String(Math.floor(((h * 3600) % 60) + 1e-6) % 60).padStart(2, '0');
    },
  };
  ops.clock = clock;
  ops.PHASES = ['control', 'command', 'actuate', 'process', 'environment', 'sense', 'record'];
  const tickFns = Object.fromEntries(ops.PHASES.map((p) => [p, []]));
  // Note: fn(dt, t) runs every fixed tick in its phase; lower order first. Returns an unsubscribe function.
  ops.onTick = (phase, fn, order = 50, name = '') => {
    if (!tickFns[phase]) { H.error('ops.onTick: unknown phase ' + phase); return () => {}; }
    // Note: FINAL-INT: the profiler key is built once here, not on every tick.
    const e = { fn, order, name, key: phase + ':' + (name || '?') };
    tickFns[phase].push(e);
    tickFns[phase].sort((a, b) => a.order - b.order);
    return () => { const l = tickFns[phase]; const i = l.indexOf(e); if (i >= 0) l.splice(i, 1); };
  };
  // Note: §12 META-02: every fixed-tick handler states its native responsibility (physics | sensor | mechanical | runtime | interpreter); decisions belong in installed programs.
  const nativeDecl = new Map();
  ops.native = {
    RESP: ['physics', 'sensor', 'mechanical', 'runtime', 'interpreter'],
    // Note: key = 'phase:name' of an onTick handler (or a module part id); what = one sentence naming the physical or runtime job.
    declare(key, resp, what, owner) {
      // Note: an unknown responsibility is kept but marked invalid (META-02 reports it) so a typo never stops the world loading.
      const invalid = !ops.native.RESP.includes(resp);
      if (invalid) H.warn('native.declare ' + key + ': responsibility must be ' + ops.native.RESP.join('|') + ' (got ' + resp + ')');
      nativeDecl.set(key, { key, resp, what: what || '', owner: owner || null, invalid });
    },
    get: (key) => nativeDecl.get(key) || null,
    list: () => [...nativeDecl.values()],
    handlers: () => ops.PHASES.flatMap((p) => tickFns[p].map((e) => ({ key: e.key, phase: p, order: e.order, decl: nativeDecl.get(e.key) || null }))),
  };
  const tickErr = new Map();
  // Note: C12-CORE perf: reachability answers are memoised only inside one tick handler (cleared between handlers and by any edge change or dispatched write).
  let inTick = false;
  const reachMemo = new Map();
  // Note: C12-CORE perf (LANG 08:55): node liveness is memoised on the same terms as reachMemo, so shared trunk nodes cost one alive() per handler.
  const aliveMemo = new Map();
  let aliveOn = false;
  function memoClear() { reachMemo.clear(); aliveMemo.clear(); }
  // Note: debug profiler: ops.profile.start(); …; ops.profile.report() → [{handler, ms, n, usPerTick}] sorted by cost.
  ops.profile = {
    on: false, data: {},
    start() { this.data = {}; this.on = true; },
    stop() { this.on = false; },
    report() { return Object.entries(this.data).map(([k, r]) => ({ handler: k, ms: +r.ms.toFixed(2), n: r.n, usPerTick: +((r.ms * 1000) / Math.max(1, r.n)).toFixed(2) })).sort((a, b) => b.ms - a.ms); },
  };
  function runTick() {
    const dt = clock.DT;
    clock.t += dt;
    clock.tick++;
    const prof = ops.profile.on ? ops.profile.data : null;
    inTick = true;
    for (const p of ops.PHASES) {
      for (const e of tickFns[p]) {
        if (reachMemo.size || aliveMemo.size) memoClear();
        // Note: liveness is memoised only in interpreter handlers: programs change the plant through dispatch, which clears the memo.
        if (e.memoAlive === undefined) { const d = nativeDecl.get(e.key); if (d) e.memoAlive = d.resp === 'interpreter'; }
        aliveOn = !!e.memoAlive;
        const t0 = prof ? performance.now() : 0;
        try { e.fn(dt, clock.t); } catch (err) {
          // Note: a faulty subsystem never stops the physical tick; the error is reported once per handler.
          const k = p + ':' + (e.name || '?');
          if (!tickErr.has(k)) { tickErr.set(k, 1); H.error('ops tick ' + k, err); }
        }
        if (prof) { const r = prof[e.key] || (prof[e.key] = { ms: 0, n: 0 }); r.ms += performance.now() - t0; r.n++; }
      }
    }
    inTick = false;
    aliveOn = false;
    memoClear();
    H.events.emit('ops-tick', clock);
  }
  // Note: advances world time by dt seconds in fixed ticks; maxTicks bounds one call (debug jumps pass a large value).
  ops.advance = (dt, maxTicks = 16) => {
    if (!(dt > 0) || ops.run.status !== 'active') return 0;
    clock.acc += dt;
    let n = 0;
    while (clock.acc >= clock.DT && n < maxTicks) { clock.acc -= clock.DT; runTick(); n++; }
    if (n >= maxTicks) clock.acc = Math.min(clock.acc, clock.DT);
    return n;
  };
  // Note: true while the world may advance: started, not paused, visible, run active, not suspended by a storage failure.
  ops.worldRunning = () => !!(H.app && H.app.started && !H.app.paused && !ops.suspended && ops.run.status === 'active' && !(typeof document !== 'undefined' && document.hidden));
  ops.suspended = false;

  // ------------------------------------------------------------ entities (one ID namespace)
  // Note: family ∈ equip | slot | stock | record | group | stop | store | link | terminal | handle; types = declared type strings.
  const ents = new Map();
  ops.entity = {
    add(id, family, types, obj) {
      if (!id || typeof id !== 'string') { H.error('ops.entity.add: bad id'); return null; }
      if (ents.has(id) && ents.get(id).family !== family) H.warn('ops entity ' + id + ' changes family');
      const e = { id, family, types: (types || []).slice(), obj: obj || null };
      ents.set(id, e);
      return e;
    },
    get: (id) => ents.get(id) || null,
    has: (id) => ents.has(id),
    remove: (id) => ents.delete(id),
    list: (family) => [...ents.values()].filter((e) => !family || e.family === family),
  };
  // Note: splits a path "thermal.loop_b.outlet_temperature" into the longest registered entity prefix and the member rest.
  ops.splitPath = (path) => {
    const parts = String(path).split('.');
    for (let i = parts.length; i > 0; i--) {
      const id = parts.slice(0, i).join('.');
      if (ents.has(id)) return { entity: id, member: parts.slice(i).join('.') || null };
    }
    return { entity: null, member: null };
  };

  // ------------------------------------------------------------ interface catalogue
  // Note: one authoritative declaration per (code, version): documentation, validation and dispatch all read it.
  const cat = new Map();
  const key = (code, v) => code + '@' + v;
  ops.catalog = {
    define(d) {
      if (!d || !/^[A-Z][A-Z0-9_]*$/.test(d.code || '') || !d.version) { H.error('catalog.define: needs code (UPPER_CASE) and version'); return null; }
      const decl = Object.assign({ title: d.code, manual: null, manualRev: 1, members: {}, doc: '' }, d);
      for (const [n, m] of Object.entries(decl.members)) {
        // Note: §12: kind 'event' declares a typed event the equipment emits (params = payload fields).
        if (!['obs', 'setting', 'op', 'event'].includes(m.kind)) H.error(`catalog ${d.code}.${n}: kind must be obs|setting|op|event`);
        m.name = n;
        m.params = m.params || {};
        for (const [pn, p] of Object.entries(m.params)) p.name = pn;
      }
      cat.set(key(d.code, d.version), decl);
      // Note: FINAL-INT: the generation lets readers cache member lookups until the next define.
      ops.catalog.gen++;
      return decl;
    },
    get: (code, version) => {
      if (version) return cat.get(key(code, version)) || null;
      let best = null;
      for (const d of cat.values()) if (d.code === code && (!best || d.version > best.version)) best = d;
      return best;
    },
    member(code, version, name) { const d = ops.catalog.get(code, version); return d && d.members[name] ? d.members[name] : null; },
    gen: 0,
    list: () => [...cat.values()],
    versions: (code) => [...cat.values()].filter((d) => d.code === code).map((d) => d.version),
  };
  // Note: record/value type names (THM_CFG, RX_STORE, CTL_LINK …) are declared for documentation and validation.
  const valueTypes = new Map();
  ops.types = {
    define(name, def) { valueTypes.set(name, Object.assign({ name, title: name, doc: '' }, def)); return valueTypes.get(name); },
    get: (name) => valueTypes.get(name) || null,
    list: () => [...valueTypes.values()],
  };
  // Note: parses "SLOT<CTL_LINK>" → {base: 'SLOT', arg: 'CTL_LINK'}; plain names → {base: name, arg: null}.
  ops.parseType = (t) => { const m = /^([A-Z][A-Z0-9_]*)(?:<([A-Z][A-Z0-9_|]*)>)?$/.exec(String(t || '').trim()); return m ? { base: m[1], arg: m[2] || null } : null; };
  // Note: true if entity id may be bound to a setting of type t (explicit declaration only, never duck typing).
  // Note: FINAL-INT: parsed type names are memoised for conforms (parseType is pure).
  const ptMemo = new Map();
  const cfCache = new WeakMap();
  ops.conforms = (id, t) => {
    const e = ents.get(id);
    if (!e) return false;
    let cc = cfCache.get(e);
    if (!cc || cc.n !== e.types.length) { cc = { n: e.types.length, m: new Map() }; cfCache.set(e, cc); }
    let r = cc.m.get(t);
    if (r === undefined) { r = conformsRaw(e, t); cc.m.set(t, r); }
    return r;
  };
  // Note: C12-CORE perf: answers are cached per entity record until its type list grows (types are only ever pushed).
  function conformsRaw(e, t) {
    let pt = ptMemo.get(t);
    if (pt === undefined) { pt = ops.parseType(t); if (ptMemo.size < 2000) ptMemo.set(t, pt); }
    if (!pt) return false;
    for (const s of e.types) {
      if (s === t) return true;
      const [code] = s.split('@');
      if (!pt.arg && code === pt.base) return true;
    }
    return false;
  }

  // ------------------------------------------------------------ equipment
  // Note: descriptor {id, label, kind, location {area, room, pos?}, interfaces [{code, version}], manual?, docTerminal?, groups?, subsystem, host?, impl {alive(), read(field, ctx), set(name, value, ctx), call(member, args, op, ctx), inspect?()}, state}.
  const equip = new Map();
  const groups = new Map();
  ops.equip = {
    add(d) {
      if (!d || !d.id) { H.error('equip.add: needs id'); return null; }
      const e = Object.assign({ label: d.id, kind: 'device', location: {}, interfaces: [], groups: [], subsystem: null, impl: {}, state: {} }, d);
      equip.set(e.id, e);
      ops.entity.add(e.id, 'equip', e.interfaces.map((i) => key(i.code, i.version)), e);
      for (const g of e.groups) ops.equip.addToGroup(g, e.id);
      return e;
    },
    get: (id) => equip.get(id) || null,
    list: (filter) => [...equip.values()].filter((e) => !filter || (typeof filter === 'function' ? filter(e) : Object.entries(filter).every(([k, v]) => e[k] === v))),
    // Note: read-only console view; only samples equipment already reachable from the named terminal, without raising dispatch diagnostics.
    observe(id, field, context) {
      const d = equip.get(id), t = context && context.terminal ? ops.term.get(context.terminal) : null;
      if (!d || !t || !ops.net || !ops.net.reachable(t.node, id)) return { reachable: false, sample: null };
      try { return { reachable: true, sample: d.impl && d.impl.read ? d.impl.read(field, { terminal: t.id, view: true }) || null : null }; }
      catch (_) { return { reachable: true, sample: null }; }
    },
    addToGroup(g, id) {
      if (!groups.has(g)) { groups.set(g, []); ops.entity.add(g, 'group', ['GROUP'], { id: g }); }
      const l = groups.get(g);
      if (!l.includes(id)) l.push(id);
    },
    group: (g) => (groups.get(g) || []).slice(),
    groups: () => [...groups.keys()],
    alive(id) { const e = equip.get(id); if (!e) return false; try { return e.impl.alive ? !!e.impl.alive() : true; } catch (err) { return false; } },
    iface(id, code) { const e = equip.get(id); return e ? e.interfaces.find((i) => i.code === code) || null : null; },
  };

  // ------------------------------------------------------------ network (data / power / service reachability)
  // Note: nodes are entity ids; an edge is usable when its ok() holds, every `via` entity is alive, and both end nodes are alive.
  const edges = [];
  // Note: node → incident edges index, rebuilt lazily after edge()/remove() (callers must not mutate `edges` directly).
  let adj = null;
  const edgeIdx = new Map();
  function adjacency() {
    if (adj) return adj;
    adj = new Map();
    for (const e of edges) {
      if (!adj.has(e.a)) adj.set(e.a, []);
      if (!adj.has(e.b)) adj.set(e.b, []);
      adj.get(e.a).push(e);
      if (e.b !== e.a) adj.get(e.b).push(e);
    }
    return adj;
  }
  const NO_EDGES = [];
  ops.net = {
    edges,
    edge(d) {
      const e = Object.assign({ id: d.a + '~' + d.b, kind: 'data', via: [], ok: null }, d);
      const old = edgeIdx.get(e.id);
      const i = old ? edges.indexOf(old) : -1;
      if (i >= 0) edges[i] = e; else edges.push(e);
      edgeIdx.set(e.id, e);
      adj = null;
      memoClear();
      return e;
    },
    remove(id) { const old = edgeIdx.get(id); const i = old ? edges.indexOf(old) : -1; if (i >= 0) edges.splice(i, 1); edgeIdx.delete(id); adj = null; memoClear(); },
    get: (id) => edgeIdx.get(id) || null,
    at: (node) => (adjacency().get(node) || NO_EDGES).slice(),
    usable(e) {
      try {
        if (e.ok && !e.ok()) return false;
        for (const v of e.via) if (!nodeAlive(v)) return false;
        return true;
      } catch (err) { return false; }
    },
    // Note: BFS path of edge ids from a to b over usable edges of kind; null if unreachable.
    path(a, b, kind = 'data') {
      if (a === b) return [];
      if (!nodeAlive(a) || !nodeAlive(b)) return null;
      const prev = new Map([[a, null]]);
      const q = [a];
      const A = adjacency();
      for (let qi = 0; qi < q.length; qi++) {
        const n = q[qi];
        // Note: a node's liveness is tested only when it has an unvisited neighbour to pass on to (leaf devices never are); same paths as testing it on discovery, far fewer alive() calls.
        let live = qi === 0 ? true : null;
        for (const e of A.get(n) || NO_EDGES) {
          if (e.kind !== kind) continue;
          const o = e.a === n ? e.b : e.b === n ? e.a : null;
          if (!o || prev.has(o)) continue;
          if (live === null) live = nodeAlive(n);
          if (!live) break;
          if (!ops.net.usable(e)) continue;
          prev.set(o, { n, e: e.id });
          if (o === b) {
            const out = [];
            for (let c = b; prev.get(c); c = prev.get(c).n) out.unshift(prev.get(c).e);
            return out;
          }
          q.push(o);
        }
      }
      return null;
    },
    reachable(a, b, kind = 'data') {
      const key = kind + '|' + a + '|' + b;
      if (inTick) { const m = reachMemo.get(key); if (m !== undefined) return m; }
      const r = reachSearch(a, b, kind, key);
      if (inTick) reachMemo.set(key, r);
      return r;
    },
  };
  // Note: FINAL-INT: the last path found for (a, b, kind) is re-checked first; while every node and edge on it still holds, a path exists (same answer as the search).
  const lastPath = new Map();
  function reachSearch(a, b, kind, key) {
    const last = lastPath.get(key);
    if (last && pathHolds(a, b, kind, last)) return true;
    const p = ops.net.path(a, b, kind);
    if (p === null) { lastPath.delete(key); return false; }
    if (lastPath.size > 4096) lastPath.clear();
    lastPath.set(key, p);
    return true;
  }
  function pathHolds(a, b, kind, ids) {
    if (a === b) return true;
    if (!nodeAlive(a) || !nodeAlive(b)) return false;
    let n = a;
    for (let i = 0; i < ids.length; i++) {
      const e = edgeIdx.get(ids[i]);
      if (!e || e.kind !== kind) return false;
      const o = e.a === n ? e.b : e.b === n ? e.a : null;
      if (!o) return false;
      if (i > 0 && !nodeAlive(n)) return false;
      if (!ops.net.usable(e)) return false;
      n = o;
    }
    return n === b;
  }
  function nodeAlive(id) {
    if (!aliveOn) return nodeAliveNow(id);
    let v = aliveMemo.get(id);
    if (v === undefined) { v = nodeAliveNow(id); aliveMemo.set(id, v); }
    return v;
  }
  function nodeAliveNow(id) {
    const e = ents.get(id);
    if (!e) return true;
    if (e.family === 'equip') return ops.equip.alive(id);
    if (e.obj && typeof e.obj.alive === 'function') { try { return !!e.obj.alive(); } catch (err) { return false; } }
    return true;
  }
  ops.nodeAlive = nodeAlive;

  // ------------------------------------------------------------ identity (content hash independent of ids, copies and receipts)
  // Note: canon = stable JSON (sorted keys, no undefined, non-finite numbers as null); hash = 128-bit four-lane FNV-1a, not cryptographic.
  function canon(v, depth) {
    depth = depth || 0;
    if (depth > 64) return '"~deep"';
    if (v === null || v === undefined) return 'null';
    const t = typeof v;
    if (t === 'number') return Number.isFinite(v) ? String(v === 0 ? 0 : v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'string') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map((x) => (typeof x === 'function' ? 'null' : canon(x, depth + 1))).join(',') + ']';
    if (t === 'object') {
      const keys = Object.keys(v).sort().filter((k) => v[k] !== undefined && typeof v[k] !== 'function');
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(v[k], depth + 1)).join(',') + '}';
    }
    return 'null';
  }
  const HASH_PRIME = [16777619, 16777633, 16777639, 16777669];
  const HASH_SEED = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  function hash(str) {
    const h = HASH_SEED.slice();
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k] ^ (c + k * 131), HASH_PRIME[k]);
    }
    for (let k = 0; k < 4; k++) { h[k] ^= h[(k + 1) & 3] >>> 13; h[k] = Math.imul(h[k] ^ (h[k] >>> 15), 0x2c1b3c6d); h[k] ^= h[k] >>> 16; }
    return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  // Note: identity subset of a record; the record id (may be a packet id), copies, holders, receipts, provenance, origin and revision are NOT content.
  function recordContent(r) {
    return { type: r.type, title: r.title, target: r.target === undefined ? null : r.target, data: r.data === undefined ? null : r.data };
  }
  ops.ident = {
    canon: (v) => canon(v),
    hash,
    contentId: (v) => 'c-' + hash(canon(v)),
    recordContent,
    recordContentId: (r) => ops.ident.contentId(recordContent(r)),
    // Note: stable id from production facts only; never from a packet id or reception time.
    stableId: (prefix, p) => String(prefix || 'id') + '-' + hash(canon({ producer: p.producer === undefined ? null : p.producer, producedAt: p.producedAt === undefined ? null : p.producedAt, contentId: p.contentId, revision: p.revision || 1 })),
  };

  // ------------------------------------------------------------ audit census (category registry; generality check reads it)
  // Note: register(category, {list: () => items, required: ['origin.kind', ...], check?: (item) => string[]}); a required path is missing when its value is undefined.
  const auditCats = new Map();
  const pathVal = (o, p) => p.split('.').reduce((x, k) => (x === null || x === undefined ? undefined : x[k]), o);
  ops.audit = {
    register(category, spec) { auditCats.set(category, Object.assign({ list: () => [], required: [] }, spec)); },
    categories: () => [...auditCats.keys()],
    census() {
      const categories = {};
      let total = 0;
      for (const [name, c] of auditCats) {
        const items = c.list() || [];
        const violations = [];
        for (const it of items) {
          const idOf = (x) => (x && (x.id || x.name)) || '?';
          const miss = c.required.filter((p) => pathVal(it, p) === undefined);
          if (c.check) { try { miss.push(...(c.check(it) || [])); } catch (e) { miss.push('check threw ' + e.message); } }
          if (miss.length) violations.push({ id: idOf(it), missing: miss });
        }
        categories[name] = { count: items.length, violations };
        total += violations.length;
      }
      return { categories, violations: total };
    },
  };
  // Note: lazy lists, so the registries below may be defined later in this file or in later files.
  ops.audit.register('parts', { list: () => (ops.equip ? ops.equip.list() : []), required: ['id', 'label', 'kind'] });
  ops.audit.register('controls', { list: () => (ops.controls && ops.prog ? ops.controls.list().concat(ops.prog.list((p) => p.kind === 'binding')) : []), required: ['id', 'kind'] });
  ops.audit.register('connections', { list: () => (ops.net ? ops.net.edges : []), required: ['id', 'a', 'b'] });
  ops.audit.register('handlers', { list: () => (ops.native ? ops.native.handlers() : []), required: ['key', 'phase', 'decl.resp', 'decl.what'], check: (h) => (/story|plot|campaign|beat/i.test(h.key + ' ' + ((h.decl && h.decl.what) || '')) ? ['declaration names a story, plot, campaign or beat'] : []) });

  // ------------------------------------------------------------ records (configuration baselines, evidence, archives)
  // Note: {id, type, title, target?, data, copies: [{store, ok}], provenance {source, t, note}, evidence?, sealed?} plus the identity fields below; available while one copy's store is alive.
  // Note: identity fields: producedAt, producedUncertaintyS, origin {kind, producer, external} (frozen), contentId, revision, supersedes?, claims {field: {value, status}}, receipts []; holders is a derived non-enumerable getter.
  const records = new Map();
  const CLAIM_STATUS = { claimed: 1, verified: 1, unknown: 1 };
  const ORIGIN_KIND = { produced: 1, historical: 1, received: 1, derived: 1, unknown: 1 };
  function holdersOf(r) {
    return (r.copies || []).map((c) => ({ store: c.store, ok: c.ok !== false && nodeAlive(c.store), t: c.t === undefined ? null : c.t, verified: c.verified === true }));
  }
  // Note: idempotent; fills only what is missing, so an old save or a saved-and-reloaded record normalises to itself.
  function normaliseRecord(r) {
    const prov = r.provenance || {};
    const o = r.origin || {};
    const producedAt = Number.isFinite(r.producedAt) ? r.producedAt : Number.isFinite(prov.t) ? prov.t : null;
    const kind = ORIGIN_KIND[o.kind] ? o.kind : producedAt === null ? 'unknown' : producedAt < clock.t ? 'historical' : 'produced';
    const producer = o.producer !== undefined && o.producer !== null ? o.producer : prov.source !== undefined ? prov.source : null;
    r.producedAt = producedAt;
    r.producedUncertaintyS = Number.isFinite(r.producedUncertaintyS) ? r.producedUncertaintyS : null;
    // Note: origin.inputs is lineage (what the producer consumed); kept frozen, never part of content identity.
    r.origin = Object.freeze(Array.isArray(o.inputs) ? { kind, producer, external: o.external === true, inputs: Object.freeze(o.inputs.map((x) => Object.freeze(x))) } : { kind, producer, external: o.external === true });
    r.contentId = r.contentId || ops.ident.recordContentId(r);
    r.revision = Number.isInteger(r.revision) && r.revision >= 1 ? r.revision : 1;
    const claims = {};
    const given = r.claims || {};
    for (const f of ['author', 'time']) {
      const g = given[f];
      const v = g && g.value !== undefined ? g.value : f === 'author' ? producer : producedAt;
      claims[f] = { value: v === undefined ? null : v, status: g && CLAIM_STATUS[g.status] ? g.status : v === null || v === undefined ? 'unknown' : 'claimed' };
    }
    for (const f of Object.keys(given)) if (!claims[f]) claims[f] = { value: given[f] && given[f].value !== undefined ? given[f].value : null, status: given[f] && CLAIM_STATUS[given[f].status] ? given[f].status : 'unknown' };
    r.claims = claims;
    r.receipts = Array.isArray(r.receipts) ? r.receipts : [];
    if (!Object.getOwnPropertyDescriptor(r, 'holders')) Object.defineProperty(r, 'holders', { enumerable: false, configurable: true, get() { return holdersOf(this); } });
    return r;
  }
  ops.records = {
    add(r) {
      if (!r || !r.id) { H.error('records.add: needs id'); return null; }
      const e = ops.records.normalise(Object.assign({ type: 'RECORD', title: r.id, data: null, copies: [], provenance: {} }, r));
      records.set(e.id, e);
      ops.entity.add(e.id, 'record', [e.type], e);
      return e;
    },
    normalise: normaliseRecord,
    get: (id) => records.get(id) || null,
    list: (filter) => [...records.values()].filter((r) => !filter || filter(r)),
    copiesOk(id) { const r = records.get(id); return r ? r.copies.filter((c) => c.ok !== false && nodeAlive(c.store)) : []; },
    available(id) { const r = records.get(id); return !!r && (r.copies.length === 0 || ops.records.copiesOk(id).length > 0); },
    holders(id) { const r = records.get(id); return r ? holdersOf(r) : []; },
    // Note: reception appends a receipt; production facts and content identity are never touched.
    receive(id, rc) {
      const rec = records.get(id);
      if (!rec || !rc) return null;
      const fr = rc.frames || {};
      const receipt = { t: Number.isFinite(rc.t) ? rc.t : clock.t, holder: rc.holder === undefined ? null : rc.holder, via: rc.via === undefined ? null : rc.via, contact: rc.contact === undefined ? null : rc.contact, uncertaintyS: Number.isFinite(rc.uncertaintyS) ? rc.uncertaintyS : null, complete: rc.complete !== false, fraction: Number.isFinite(rc.fraction) ? rc.fraction : 1, frames: { present: fr.present || 0, corrupt: fr.corrupt || 0, missing: fr.missing || 0 } };
      rec.receipts.push(receipt);
      return receipt;
    },
    // Note: true while the stored content still hashes to the identity frozen at production.
    verify(id) { const r = records.get(id); return !!r && ops.ident.recordContentId(r) === r.contentId; },
  };
  ops.audit.register('records', { list: () => [...records.values()], required: ['origin.kind', 'origin.producer', 'origin.external', 'producedAt', 'producedUncertaintyS', 'contentId', 'revision', 'claims', 'receipts'] });

  // ------------------------------------------------------------ manuals (read only at documentation terminals)
  // Note: {id, rev, title, kind: interface|equipment|service|drawing|errors|notice|index, terminal, covers {interfaces: ['ROB_SVC@1'], equipment: [], errors: [], ops: []}, sections: [{h, body}], store?}.
  const docs = new Map();
  ops.docs = {
    add(d) {
      if (!d || !d.id) { H.error('docs.add: needs id'); return null; }
      const e = Object.assign({ rev: 1, title: d.id, kind: 'service', terminal: null, covers: {}, sections: [] }, d);
      docs.set(e.id + '#' + e.rev, e);
      return e;
    },
    get(id, rev) {
      if (rev) return docs.get(id + '#' + rev) || null;
      let best = null;
      for (const d of docs.values()) if (d.id === id && (!best || d.rev > best.rev)) best = d;
      return best;
    },
    list: (filter) => [...docs.values()].filter((d) => !filter || filter(d)),
    atTerminal: (tid) => [...docs.values()].filter((d) => d.terminal === tid || (Array.isArray(d.terminals) && d.terminals.includes(tid))),
    readable(d) { return !d.store || nodeAlive(d.store); },
  };

  // ------------------------------------------------------------ diagnostics (stable catalogue codes, separate execution ids)
  const diagDefs = new Map();
  const diagLog = [];
  const diagOwners = new Map(Object.entries({ core: 'Ops core and dispatch', lang: 'Ops language', plant: 'Power plant and breakers', services: 'Ship services', 'c12-lifts': 'Lifts', 'c31-belts': 'Moving belts', flight: 'Flight and docking', cw: 'Caution and warning', damage: 'Structure and damage' }));
  let diagSeq = 0;
  ops.diag = {
    define(d) {
      if (!d || !d.code) { H.error('diag.define: needs code'); return null; }
      if (diagDefs.has(d.code) && diagDefs.get(d.code).owner !== d.owner) H.warn('diag code redefined ' + d.code);
      diagDefs.set(d.code, Object.assign({ title: d.code, reporter: '', semantics: '', causes: [], refs: [], manual: null }, d));
      return diagDefs.get(d.code);
    },
    get: (code) => diagDefs.get(code) || null,
    defs: () => [...diagDefs.values()],
    // Note: RC19-rc-3: the human title of a diagnostic owner (chapter key); a new owner needs a title here, guided-ui-layout-check fails otherwise.
    owner(id, title) { if (title) diagOwners.set(id, String(title)); return diagOwners.get(id) || null; },
    // Note: e = {code, detail?, device?, terminal?, program?, rev?, run?, step?, member?, arg?, expected?, got?, refs?}; returns the logged entry.
    raise(e) {
      const def = diagDefs.get(e.code);
      if (!def) H.warn('diag.raise: undefined code ' + e.code);
      const entry = Object.assign({ id: 'D' + String(++diagSeq).padStart(6, '0'), t: clock.t, title: def ? def.title : e.code, refs: def ? def.refs : [] }, e);
      diagLog.push(entry);
      if (diagLog.length > 2000) diagLog.splice(0, diagLog.length - 2000);
      H.events.emit('ops-diag', entry);
      return entry;
    },
    log: (filter) => diagLog.filter((d) => !filter || filter(d)),
  };

  // ------------------------------------------------------------ operations (durable identities; interpreter waits reference them)
  // Note: op {id, kind, device, member, args, origin {terminal, program, rev, run, step}, status: requested|accepted|running|done|failed|rejected, flags {done, open, …}, progress, result, error {code, detail}, log, created, updated, data, keep?}; set keep = true on ops other state references long after they finish (prune skips them).
  const opsList = new Map();
  let opSeq = 0;
  const TERMINAL_OP = { done: 1, failed: 1, rejected: 1 };
  ops.op = {
    create(d) {
      const o = Object.assign({ id: 'OP-' + String(++opSeq).padStart(6, '0'), kind: 'OP', device: null, member: null, args: {}, origin: {}, status: 'requested', flags: {}, progress: 0, result: null, error: null, log: [], data: {} }, d);
      o.created = o.updated = clock.t;
      opsList.set(o.id, o);
      ops.entity.add(o.id, 'handle', ['OP<' + o.kind + '>'], o);
      H.events.emit('ops-op', o);
      return o;
    },
    // Note: patch = {status?, progress?, flags?, error?, result?, note?}; terminal statuses are final.
    update(o, patch) {
      if (typeof o === 'string') o = opsList.get(o);
      if (!o) return null;
      if (TERMINAL_OP[o.status] && patch.status && patch.status !== o.status) return o;
      if (patch.status) o.status = patch.status;
      if (patch.progress !== undefined) o.progress = patch.progress;
      if (patch.flags) Object.assign(o.flags, patch.flags);
      if (patch.status === 'done') o.flags.done = true;
      if (patch.error) o.error = patch.error;
      if (patch.result !== undefined) o.result = patch.result;
      if (patch.note) { o.log.push({ t: clock.t, msg: patch.note }); if (o.log.length > 60) o.log.shift(); }
      o.updated = clock.t;
      if (o.lite) return o;
      if (TERMINAL_OP[o.status] && o.data && o.data.transient && !o.keep && !o.queuedDrop) { o.queuedDrop = true; transQ.push(o); }
      H.events.emit('ops-op', o);
      return o;
    },
    get: (id) => opsList.get(id) || null,
    // Note: §12: removes one finished operation from the register (controller-issued work nobody references); refuses active or kept ones.
    drop(id) { const o = opsList.get(id); if (!o || !TERMINAL_OP[o.status] || o.keep) return false; opsList.delete(id); ents.delete(id); return true; },
    list: (filter) => [...opsList.values()].filter((o) => !filter || filter(o)),
    active: () => [...opsList.values()].filter((o) => !TERMINAL_OP[o.status]),
    finished: (o) => !!TERMINAL_OP[o.status],
    failed: (o) => o.status === 'failed' || o.status === 'rejected',
    // Note: drops finished ops older than maxAge world seconds (never ones flagged keep); bounds save size and memory. Returns the number removed.
    prune(maxAge = 7200, keepRecent = 300) {
      const fin = [...opsList.values()].filter((o) => TERMINAL_OP[o.status] && !o.keep && clock.t - o.updated > maxAge);
      const excess = opsList.size - keepRecent;
      if (excess <= 0) return 0;
      let n = 0;
      for (const o of fin) { if (n >= excess) break; opsList.delete(o.id); ents.delete(o.id); n++; }
      return n;
    },
  };
  // Note: finished ops with data.transient = true leave the register 30 world seconds after they finish (checked every 10 s).
  const transQ = [];
  // Note: pruning runs in the record phase every 10 world minutes.
  ops.onTick('record', () => {
    if (clock.tick % 40 === 0 && transQ.length) { let i = 0; while (i < transQ.length && clock.t - transQ[i].updated >= 30) { const o = transQ[i++]; if (!o.keep && opsList.get(o.id) === o) { opsList.delete(o.id); ents.delete(o.id); } } if (i) transQ.splice(0, i); }
    if (clock.tick % 2400 === 0) ops.op.prune();
  }, 99, 'core-op-prune');
  ops.native.declare('record:core-op-prune', 'runtime', 'Bounds the operation register (finished and transient operations).', 'core');

  // ------------------------------------------------------------ telemetry
  // Note: a sample {v (number | quantity | string | bool), t (sample world time), src, quality: good|stale|suspect|bad|none, note?}; age is computed at read time.
  ops.sample = (v, src, quality = 'good', t = clock.t, note) => ({ v, t, src, quality, note: note || null });
  ops.age = (s) => (s && Number.isFinite(s.t) ? clock.t - s.t : Infinity);
  // Note: a sensor keeps its last good sample; when it or its path is down, reads return that sample marked stale (or none).
  ops.sensor = (id, measure, opts = {}) => {
    const s = { id, last: null, alive: opts.alive || (() => true), measure, error: opts.error || null };
    s.read = () => {
      if (!s.alive()) return s.last ? Object.assign({}, s.last, { quality: 'stale' }) : ops.sample(null, id, 'none', -Infinity);
      let v = measure();
      if (s.error) v = s.error(v);
      s.last = ops.sample(v, id, 'good');
      return s.last;
    };
    ops.entity.add(id, 'sensor', ['SENSOR'], s);
    return s;
  };

  // ------------------------------------------------------------ terminals
  // Note: {id, role: ops|altops|prog|doc|stores|info|panel|lobby, label, area, room, pos?, normal?, caps: [], subsystem?, node (network node id, default id), power?, alive?()}.
  const terms = new Map();
  ops.term = {
    add(d) {
      const t = Object.assign({ caps: [], label: d.id, node: d.id }, d);
      terms.set(t.id, t);
      ops.entity.add(t.id, 'terminal', ['TERMINAL'], t);
      return t;
    },
    get: (id) => terms.get(id) || null,
    list: (role) => [...terms.values()].filter((t) => !role || t.role === role),
    alive(id) { const t = terms.get(id); if (!t) return false; try { return t.alive ? !!t.alive() : true; } catch (e) { return false; } },
    can(id, cap) { const t = terms.get(id); if (!t) return false; if (Array.isArray(cap)) return cap.some((c) => ops.term.can(id, c)); return t.caps.includes(cap) || (cap === 'read' && t.role !== 'doc'); },
  };

  // ------------------------------------------------------------ dispatch (declared interface → device endpoint)
  // Note: ctx = {terminal, host?, program?, rev?, run?, step?}; the reachability origin is ctx.host (controller) or the terminal's node.
  function origin(ctx) { if (ctx && ctx.host) return ctx.host; const t = ctx && terms.get(ctx.terminal); return t ? t.node : null; }
  // Note: C12-CORE perf: member lookups are cached per device until the catalogue generation or the device's interface list changes.
  const mmCache = new WeakMap();
  function memberOf(dev, name) {
    let mc = mmCache.get(dev);
    if (!mc || mc.gen !== ops.catalog.gen || mc.n !== dev.interfaces.length) { mc = { gen: ops.catalog.gen, n: dev.interfaces.length, m: new Map() }; mmCache.set(dev, mc); }
    let r = mc.m.get(name);
    if (r !== undefined) return r;
    r = null;
    for (const i of dev.interfaces) { const m = ops.catalog.member(i.code, i.version, name); if (m) { r = { m, iface: i }; break; } }
    mc.m.set(name, r);
    return r;
  }
  ops.memberOf = (id, name) => { const d = equip.get(id); return d ? memberOf(d, name) : null; };
  // Note: §12: diagnostics keep the originating event, its source and the binding/trigger that started the run.
  function fail(code, ctx, extra) { return { ok: false, diag: ops.diag.raise(Object.assign({ code, terminal: ctx && ctx.terminal, program: ctx && ctx.program, rev: ctx && ctx.rev, run: ctx && ctx.run, step: ctx && ctx.step, event: ctx && ctx.event, source: ctx && ctx.source, binding: ctx && (ctx.binding || ctx.trigger) }, extra)) }; }
  function check(id, name, kind, ctx) {
    const dev = equip.get(id);
    if (!dev) return fail('R-REF-0001', ctx, { device: id, detail: 'no registered equipment ' + id });
    const mm = memberOf(dev, name);
    if (!mm || (kind && mm.m.kind !== kind)) return fail('R-IF-0002', ctx, { device: id, member: name, detail: `${name} is not a declared ${kind || 'member'} of ${dev.interfaces.map((i) => i.code + ' v' + i.version).join(', ') || 'this equipment'}` });
    // Note: a member cap may be one capability or an array (any-of).
    if (mm.m.cap && ctx && ctx.terminal && !ctx.host && ![].concat(mm.m.cap).some((c) => ops.term.can(ctx.terminal, c))) return fail('R-CAP-0003', ctx, { device: id, member: name, detail: `terminal lacks capability ${[].concat(mm.m.cap).join(' | ')}` });
    const from = origin(ctx);
    if (from && !(ctx.pathChecked === id && from === ctx.host) && !ops.net.reachable(from, id)) return fail(mm.m.linkError || 'E-LINK-0217', ctx, { device: id, member: name, detail: 'no acknowledgement path from ' + from });
    return { ok: true, dev, m: mm.m, iface: mm.iface };
  }
  ops.dispatch = {
    read(id, field, ctx) {
      const c = check(id, field, null, ctx);
      if (!c.ok) return c;
      if (c.m.kind === 'op' || c.m.kind === 'event') return fail('R-IF-0002', ctx, { device: id, member: field, detail: field + ' is an ' + (c.m.kind === 'op' ? 'operation' : 'event') + ', not an observation' });
      const s = c.dev.impl.read ? c.dev.impl.read(field, ctx) : null;
      return { ok: true, sample: s || ops.sample(null, id, 'none', -Infinity) };
    },
    set(id, name, value, ctx) {
      const c = check(id, name, 'setting', ctx);
      if (!c.ok) return c;
      const o = ops.op.create({ kind: 'SET', device: id, member: name, args: { value }, origin: Object.assign({}, ctx) });
      try { if (c.dev.impl.set) c.dev.impl.set(name, value, o, ctx); else ops.op.update(o, { status: 'done', note: 'accepted' }); } catch (e) { ops.op.update(o, { status: 'failed', error: { code: 'R-DEV-0009', detail: e.message } }); }
      memoClear();
      return { ok: true, op: o };
    },
    call(id, name, args, ctx) {
      const c = check(id, name, 'op', ctx);
      if (!c.ok) return c;
      const kind = (ops.parseType(c.m.result) || {}).arg || 'OP';
      const o = ops.op.create({ kind, device: id, member: name, args: Object.assign({}, args), origin: Object.assign({}, ctx) });
      try { if (c.dev.impl.call) c.dev.impl.call(name, args, o, ctx); else ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint' } }); } catch (e) { ops.op.update(o, { status: 'failed', error: { code: 'R-DEV-0009', detail: e.message } }); }
      memoClear();
      return { ok: true, op: o };
    },
    // Note: §12 fast write for compiled controllers: same checks as set(), no operation record and no 'ops-op' event; returns {ok, status, error} or {ok: false, diag}.
    write(id, name, value, ctx) {
      const c = check(id, name, 'setting', ctx);
      if (!c.ok) return c;
      const o = { id: null, lite: true, kind: 'SET', device: id, member: name, args: { value }, origin: ctx || {}, status: 'requested', flags: {}, progress: 0, result: null, error: null, log: [], data: {}, created: clock.t, updated: clock.t };
      try { if (c.dev.impl.set) c.dev.impl.set(name, value, o, ctx); else o.status = 'done'; } catch (e) { return fail('R-DEV-0009', ctx, { device: id, member: name, detail: e.message }); }
      memoClear();
      return { ok: true, status: o.status, error: o.error };
    },
    // Note: identity and reference metadata only (no operation list); last-known data is marked with its age when unreachable.
    inspect(id, ctx) {
      const dev = equip.get(id);
      if (!dev) return fail('R-REF-0001', ctx, { device: id, detail: 'no registered equipment ' + id });
      const from = origin(ctx);
      const reach = !from || ops.net.reachable(from, id);
      const iface = dev.interfaces[0];
      const man = iface ? (ops.catalog.get(iface.code, iface.version) || {}) : {};
      const docT = terms.get(dev.docTerminal || (man.manual && ops.docs.get(man.manual) ? ops.docs.get(man.manual).terminal : null));
      if (reach) dev.lastInspect = clock.t;
      const extra = dev.impl.inspect ? dev.impl.inspect(ctx) : null;
      return {
        ok: true,
        report: Object.assign({
          equipment: dev.id,
          interfaces: dev.interfaces.map((i) => i.code + ' v' + i.version),
          manual: dev.manual || (man.manual ? man.manual + ' · revision ' + (man.manualRev || 1) : null),
          location: docT ? docT.label : null,
          connection: reach ? 'responding' : 'no response',
          source: reach ? 'live registration' : 'installation record' + (dev.lastInspect !== undefined ? ' · last verified ' + clock.fmt(dev.lastInspect) : ''),
        }, extra || {}),
      };
    },
  };
  // Note: runtime and reference codes raised by core dispatch; language validation codes (V-*) belong to 82-ops-lang.js.
  ops.diag.define({ code: 'R-REF-0001', owner: 'core', title: 'reference not registered', reporter: 'dispatch', semantics: 'The named equipment is not present in the equipment register.', refs: ['OPS-LANG §3'] });
  ops.diag.define({ code: 'R-IF-0002', owner: 'core', title: 'member not declared by interface', reporter: 'dispatch', semantics: 'The equipment registration does not declare this member for its installed interface version.', refs: ['OPS-LANG §4'] });
  ops.diag.define({ code: 'R-CAP-0003', owner: 'core', title: 'terminal capability absent', reporter: 'dispatch', semantics: 'This console has no authority for the requested member. Use the relevant specialist terminal.', refs: ['OPS-LANG §6'] });
  ops.diag.define({ code: 'R-DEV-0009', owner: 'core', title: 'device endpoint fault', reporter: 'dispatch', semantics: 'The device endpoint raised an internal fault while accepting the request.', refs: [] });
  ops.diag.define({ code: 'E-LINK-0217', owner: 'core', title: 'acknowledgement unavailable', reporter: 'controller link layer', semantics: 'No acknowledgement was received over any available control path. The target may be unpowered, disconnected, or its link hardware may be damaged; the condition does not say which.', causes: ['link module damaged', 'target controller unpowered', 'network segment down'], refs: ['CTRL-LINK §4.2'] });

  // ------------------------------------------------------------ events (§12: typed physical and automatic events)
  // Note: a subscription {id, kind: binding|on|rule|native, program?, rev?, entry?, host?, terminal?, order?, handler(ev, sub)}; the same id replaces its earlier subscription, so reinstalling source never duplicates it.
  const evSubs = new Map();
  const evById = new Map();
  const evHist = [];
  let evSeq = 0, evDepth = 0;
  const EV_KEEP = 600;
  const subKey = (src, ev) => src + '|' + ev;
  // Note: source → its subscription keys in insertion order, so subscribers(src, '*') does not walk every key (programming UI: one call per control).
  const evSrcKeys = new Map();
  const evDropKey = (k, src) => { evSubs.delete(k); const set = evSrcKeys.get(src); if (set) { set.delete(k); if (!set.size) evSrcKeys.delete(src); } };
  const subMeta = (s) => { const o = {}; for (const k of Object.keys(s)) if (k !== 'handler') o[k] = s[k]; return o; };
  function eventDecl(src, name) {
    const dev = equip.get(src);
    if (!dev) return null;
    for (const i of dev.interfaces) { const m = ops.catalog.member(i.code, i.version, name); if (m && m.kind === 'event') return m; }
    return null;
  }
  function declaredEvents(src) {
    const dev = equip.get(src);
    const out = [];
    if (!dev) return out;
    for (const i of dev.interfaces) { const d = ops.catalog.get(i.code, i.version); if (d) for (const m of Object.values(d.members)) if (m.kind === 'event') out.push({ name: m.name, iface: i.code + ' v' + i.version, payload: Object.keys(m.params || {}), doc: m.doc || '' }); }
    return out;
  }
  ops.events = {
    subscribe(src, event, handler, meta) {
      if (!src || !event || typeof handler !== 'function') { H.error('events.subscribe: needs source, event and handler'); return () => {}; }
      const s = Object.assign({ id: 'SUB-' + src + '|' + event + '|' + (evSubs.size + 1), kind: 'native', order: 50 }, meta || {}, { source: src, event, handler });
      ops.events.unsubscribe(s.id);
      const k = subKey(src, event);
      if (!evSubs.has(k)) { evSubs.set(k, []); if (!evSrcKeys.has(src)) evSrcKeys.set(src, new Set()); evSrcKeys.get(src).add(k); }
      const l = evSubs.get(k);
      l.push(s);
      l.sort((a, b) => a.order - b.order);
      return () => ops.events.unsubscribe(s.id);
    },
    unsubscribe(id) {
      for (const [k, l] of evSubs) { const i = l.findIndex((s) => s.id === id); if (i >= 0) { const [rm] = l.splice(i, 1); if (!l.length) evDropKey(k, rm.source); return true; } }
      return false;
    },
    // Note: removes every subscription whose meta matches (e.g. {program: id} when a revision retires its bindings); returns the count.
    unsubscribeWhere(match) {
      let n = 0;
      for (const [k, l] of [...evSubs]) { const src0 = l.length ? l[0].source : null; for (let i = l.length - 1; i >= 0; i--) if (Object.entries(match).every(([mk, mv]) => l[i][mk] === mv)) { l.splice(i, 1); n++; } if (!l.length) evDropKey(k, src0); }
      return n;
    },
    // Note: installed receivers of (source, event), exact first, then source-wide and event-wide wildcards ('*'); metadata only.
    subscribers(src, event) {
      if (!event) event = '*';
      const out = [];
      for (const k of [subKey(src, event), subKey(src, '*'), subKey('*', event), subKey('*', '*')]) for (const s of evSubs.get(k) || []) if (!out.includes(s)) out.push(s);
      if (event === '*') for (const k of evSrcKeys.get(src) || []) for (const s of evSubs.get(k) || []) if (!out.includes(s)) out.push(s);
      return out.map(subMeta);
    },
    all: () => [...evSubs.values()].flat().map(subMeta),
    declared: declaredEvents,
    // Note: ctx carries the causal parent {event (parent event id), terminal, host, program, rev, run, step, binding, op}; fire never replays and is the only path by which bindings and ON triggers start work.
    fire(src, event, payload, ctx) {
      const c = ctx || {};
      const ev = { id: 'EV-' + String(++evSeq).padStart(6, '0'), t: clock.t, source: src, event, payload: payload && typeof payload === 'object' ? Object.assign({}, payload) : payload === undefined ? {} : { value: payload }, parent: c.event || null, origin: {}, status: 'delivered', reason: null, delivered: [] };
      for (const k of ['terminal', 'host', 'program', 'rev', 'run', 'step', 'binding', 'trigger', 'op', 'control', 'local', 'by', 'via', 'remote']) if (c[k] !== undefined && c[k] !== null) ev.origin[k] = c[k];
      const dev = equip.get(src);
      const ctl = dev && dev.control;
      // Note: a registered control only emits the events its interface declares.
      if (ctl && !eventDecl(src, event)) { ev.status = 'rejected'; ev.reason = 'R-EV-0004'; ops.diag.raise({ code: 'R-EV-0004', device: src, member: event, detail: event + ' is not an event of ' + dev.interfaces.map((i) => i.code + ' v' + i.version).join(', ') }); }
      // Note: a panel contact reaches its bindings only through a powered control and a live path to its host controller.
      else if (ctl && !ops.equip.alive(src)) { ev.status = 'undelivered'; ev.reason = 'no supply at the control'; }
      else if (ctl && ctl.host && !ops.net.reachable(src, ctl.host)) { ev.status = 'undelivered'; ev.reason = 'no path to host ' + ctl.host; }
      else if (evDepth >= 16) { ev.status = 'rejected'; ev.reason = 'R-EV-0005'; ops.diag.raise({ code: 'R-EV-0005', device: src, member: event, detail: 'event cascade deeper than 16 at ' + src + ' ' + event }); }
      evHist.push(ev);
      evById.set(ev.id, ev);
      if (evHist.length > EV_KEEP) evById.delete(evHist.shift().id);
      if (ev.status === 'delivered') {
        const subs = [];
        for (const k of [subKey(src, event), subKey(src, '*'), subKey('*', event), subKey('*', '*')]) for (const s of evSubs.get(k) || []) if (!subs.includes(s)) subs.push(s);
        evDepth++;
        try {
          for (const s of subs) {
            const rec = { sub: s.id, kind: s.kind, program: s.program || null, rev: s.rev || null, result: null, error: null };
            try {
              const r = s.handler(ev, subMeta(s));
              rec.result = r === undefined || r === null ? null : typeof r === 'object' ? r.id || r.run || r.note || (r.ok === false ? 'rejected' : 'accepted') : String(r);
              if (r && typeof r === 'object' && r.ok === false) rec.error = (r.diag && r.diag.code) || r.code || 'rejected';
            } catch (err) { rec.error = 'R-DEV-0009'; H.error('ops event handler ' + s.id, err); }
            ev.delivered.push(rec);
          }
        } finally { evDepth--; }
        if (!subs.length) ev.status = 'no-receiver';
      }
      // Note: 'ops-ev' (not 'ops-event', which is FLIGHT's incident event).
      H.events.emit('ops-ev', ev);
      return ev;
    },
    get: (id) => evById.get(id) || null,
    // Note: filter = {source?, event?, since?, status?, limit?} or a predicate; newest last.
    history(filter) {
      let l = evHist;
      if (typeof filter === 'function') l = l.filter(filter);
      else if (filter) l = l.filter((e) => (!filter.source || e.source === filter.source) && (!filter.event || e.event === filter.event) && (filter.since === undefined || e.t >= filter.since) && (!filter.status || e.status === filter.status));
      return filter && filter.limit ? l.slice(-filter.limit) : l.slice();
    },
    // Note: causal chain of an event id back to its first cause (oldest first); stops at pruned history.
    chain(id) { const out = []; let e = evById.get(id); while (e && out.length < 32) { out.unshift(e); e = e.parent ? evById.get(e.parent) : null; } return out; },
    // Note: normalised provenance for run and operation records: {event, source, binding, trigger, rev}.
    origin(ctx) { const c = ctx || {}; const e = c.event ? evById.get(c.event) : null; return { event: c.event || null, source: c.source || (e ? e.source : null), name: e ? e.event : c.eventName || null, binding: c.binding || null, trigger: c.trigger || null, rev: c.rev || null }; },
    get seq() { return evSeq; },
  };
  ops.diag.define({ code: 'R-EV-0004', owner: 'core', title: 'event not declared by control', reporter: 'event system', semantics: 'The control interface does not declare this event; nothing was delivered.', refs: ['CTL-PANEL §2'] });
  ops.diag.define({ code: 'R-EV-0005', owner: 'core', title: 'event cascade limit', reporter: 'event system', semantics: 'Programs fired events from event handlers more than 16 levels deep; the innermost event was not delivered. Look for a binding that re-triggers its own source.', refs: ['CTL-PANEL §3'] });

  // ------------------------------------------------------------ physical controls (§12.4 buttons, switches, selectors, key switches)
  // Note: d = {id, label, kind: button|switch|selector|key, events?, values? (selector), initial?, pos?, normal?, host, bus?, circuit?, subsystem, location?, docTerminal?, progTerminal?, powered?(), alive?()}; a control is equipment with interface CTL_<KIND> v1.
  const CTL_IF = { button: 'CTL_BUTTON', switch: 'CTL_SWITCH', selector: 'CTL_SELECTOR', key: 'CTL_KEY' };
  const ctlState = new Map();
  function ctlPowered(d) {
    if (typeof d.powered === 'function') { try { return !!d.powered(); } catch (e) { return false; } }
    if (d.bus && ops.power && ops.power.bus) { const b = ops.power.bus(d.bus); return !b || !!b.energised; }
    return true;
  }
  ops.controls = {
    add(d) {
      if (!d || !d.id || !CTL_IF[d.kind]) { H.error('controls.add: needs id and kind button|switch|selector|key'); return null; }
      const code = CTL_IF[d.kind];
      const c = Object.assign({ label: d.id, subsystem: null, host: null, events: null }, d);
      if (!ctlState.has(c.id)) ctlState.set(c.id, { position: c.kind === 'selector' ? (c.initial !== undefined ? c.initial : (c.values || [])[0] || null) : c.kind === 'button' ? 'released' : c.initial === 'on' || c.initial === true ? 'on' : 'off', last: null, count: 0 });
      const st = () => ctlState.get(c.id);
      const e = ops.equip.add({
        id: c.id, label: c.label, kind: 'control', control: c, subsystem: c.subsystem, host: c.host,
        location: c.location || { area: c.area || null, room: c.room || null, pos: c.pos || null },
        interfaces: [{ code, version: 1 }], groups: c.groups || [], docTerminal: c.docTerminal,
        impl: {
          alive: () => (c.alive ? !!c.alive() : true) && ctlPowered(c),
          read(field) {
            const s = st();
            if (field === 'position' || field === 'state') return ops.sample(s.position, c.id);
            if (field === 'pressed') return ops.sample(s.position === 'pressed', c.id);
            if (field === 'powered') return ops.sample(ctlPowered(c), c.id);
            if (field === 'last_event') return ops.sample(s.last || 'none', c.id);
            return null;
          },
          inspect: () => ops.controls.record(c.id),
        },
      });
      // Note: the control's I/O link to its host controller; the edge carries the signal only while the control is supplied.
      if (c.host) ops.net.edge({ id: c.id + '~' + c.host, a: c.id, b: c.host, kind: 'data' });
      if (!c.events) c.events = declaredEvents(c.id).map((x) => x.name);
      if (!c.pos && e.location) c.pos = e.location.pos || null;
      return e;
    },
    // Note: the control descriptor {id, label, kind, events, host, bus, subsystem, pos, …}; its equipment entry is H.ops.equip.get(id).
    get: (id) => { const e = equip.get(id); return e && e.control ? e.control : null; },
    list: (filter) => [...equip.values()].filter((e) => e.control && (!filter || (typeof filter === 'function' ? filter(e.control) : Object.entries(filter).every(([k, v]) => e.control[k] === v)))).map((e) => e.control),
    state: (id) => { const s = ctlState.get(id); return s ? Object.assign({}, s) : null; },
    // Note: momentary contact: PRESSED now; RELEASED on release() (or at once when opts.hold is false).
    press(id, ctx, opts) {
      const c = ops.controls.get(id);
      if (!c) return null;
      const s = ctlState.get(id);
      if (c.kind !== 'button') return ops.controls.set(id, s.position !== 'on', ctx);
      s.position = 'pressed'; s.count++;
      const ev = ops.events.fire(id, 'PRESSED', {}, Object.assign({ control: id }, ctx));
      s.last = ev.id;
      if (opts && opts.hold === false) ops.controls.release(id, ctx);
      return ev;
    },
    release(id, ctx) {
      const c = ops.controls.get(id);
      const s = ctlState.get(id);
      if (!c || c.kind !== 'button' || s.position !== 'pressed') return null;
      s.position = 'released';
      return ops.events.fire(id, 'RELEASED', {}, Object.assign({ control: id }, ctx));
    },
    // Note: switches and key switches have detents: moving to the current position fires nothing.
    set(id, on, ctx) {
      const c = ops.controls.get(id);
      if (!c || (c.kind !== 'switch' && c.kind !== 'key')) return null;
      const s = ctlState.get(id);
      const p = on ? 'on' : 'off';
      if (s.position === p) return null;
      s.position = p; s.count++;
      const ev = ops.events.fire(id, on ? 'ON' : 'OFF', {}, Object.assign({ control: id }, ctx));
      s.last = ev.id;
      return ev;
    },
    toggle(id, ctx) { const s = ctlState.get(id); return s ? ops.controls.set(id, s.position !== 'on', ctx) : null; },
    select(id, value, ctx) {
      const c = ops.controls.get(id);
      if (!c || c.kind !== 'selector') return null;
      const vals = c.values || [];
      if (vals.length && !vals.includes(value)) return null;
      const s = ctlState.get(id);
      if (s.position === value) return null;
      s.position = value; s.count++;
      const ev = ops.events.fire(id, 'SELECTED', { value }, Object.assign({ control: id }, ctx));
      s.last = ev.id;
      return ev;
    },
    // Note: consultable control record (information terminals and INSPECT): events, installed bindings with revisions, host, receiving programs, terminals.
    record(id) {
      const c = ops.controls.get(id);
      if (!c) return null;
      const subs = ops.events.subscribers(id, '*');
      const prog = c.progTerminal ? [c.progTerminal] : [...terms.values()].filter((t) => t.role === 'prog' && (!c.subsystem || !t.subsystem || [].concat(t.subsystem).includes(c.subsystem))).map((t) => t.id);
      const d = ops.catalog.get(CTL_IF[c.kind], 1);
      const man = d && d.manual ? ops.docs.get(d.manual) : null;
      return {
        control: id, label: c.label, kind: c.kind, interface: CTL_IF[c.kind] + ' v1', position: ctlState.get(id).position,
        events: declaredEvents(id).map((x) => x.name + (x.payload.length ? '(' + x.payload.join(', ') + ')' : '')),
        bindings: subs.filter((s) => s.kind !== 'native').map((s) => ({ id: s.id, event: s.event, kind: s.kind, program: s.program || null, entry: s.entry || null, rev: s.rev || null, host: s.host || null, repeat: s.repeat || null })),
        receivers: [...new Set(subs.map((s) => s.entry || s.program).filter(Boolean))],
        host: c.host, bus: c.bus || null, powered: ctlPowered(c), hostReachable: !c.host || ops.net.reachable(id, c.host),
        subsystem: c.subsystem, programmingTerminals: prog,
        documentation: [c.docTerminal || (man && man.terminal) || null, d && d.manual ? d.manual : null].filter(Boolean),
        lastEvents: ops.events.history({ source: id, limit: 5 }).map((x) => ({ id: x.id, t: x.t, event: x.event, status: x.status, reason: x.reason })),
      };
    },
  };
  {
    const ev = (doc, params) => ({ kind: 'event', doc, params: params || {} });
    const ob = (type, doc, extra) => Object.assign({ kind: 'obs', type, doc }, extra || {});
    const common = { powered: ob('BOOL', 'The control panel has supply (its contacts reach the host controller).'), last_event: ob('TEXT', 'Id of the last event this control emitted.') };
    ops.catalog.define({ code: 'CTL_BUTTON', version: 1, title: 'Push-button control', manual: 'CTL-PANEL', doc: 'Momentary push-button on a physical panel. Its contact fires events; installed bindings decide what happens.', members: Object.assign({ PRESSED: ev('Contact closed by a press.'), RELEASED: ev('Contact opened when the button is let go.'), pressed: ob('BOOL', 'The button is held down.'), position: ob('ENUM', 'pressed or released.', { values: ['pressed', 'released'] }) }, common) });
    ops.catalog.define({ code: 'CTL_SWITCH', version: 1, title: 'Maintained switch control', manual: 'CTL-PANEL', doc: 'Two-position maintained switch (service or mode switch). Each change of position fires one event.', members: Object.assign({ ON: ev('Switch moved to ON.'), OFF: ev('Switch moved to OFF.'), position: ob('ENUM', 'on or off.', { values: ['on', 'off'] }) }, common) });
    ops.catalog.define({ code: 'CTL_SELECTOR', version: 1, title: 'Rotary selector control', manual: 'CTL-PANEL', doc: 'Rotary selector with labelled detents. Moving to another detent fires SELECTED with the new value.', members: Object.assign({ SELECTED: ev('Selector moved to another detent.', { value: { type: 'TEXT', required: true, doc: 'Detent label now selected.' } }), position: ob('TEXT', 'Current detent label.') }, common) });
    ops.catalog.define({ code: 'CTL_KEY', version: 1, title: 'Keyed switch control', manual: 'CTL-PANEL', doc: 'Two-position keyed switch for protected actions. Turning the key fires one event per change.', members: Object.assign({ ON: ev('Key turned to ON.'), OFF: ev('Key turned to OFF.'), position: ob('ENUM', 'on or off.', { values: ['on', 'off'] }) }, common) });
  }

  // ------------------------------------------------------------ run state
  ops.run = {
    id: 'RUN-' + Math.floor(Math.random() * 1e8).toString(36).toUpperCase(),
    status: 'active',
    outcome: null,
    cause: null,
    endedAt: null,
    // Note: outcome ∈ 'death' | 'ship-loss'; persisted by the save layer, never undone by reopening.
    end(outcome, cause) {
      if (this.status !== 'active') return;
      this.status = 'ended'; this.outcome = outcome; this.cause = cause; this.endedAt = clock.t;
      H.events.emit('ops-run', { status: 'ended', outcome, cause });
    },
  };

  // ------------------------------------------------------------ persistence registry
  // Note: each subsystem registers {save() → JSON-safe, load(data)}; 88-ops-save.js writes one versioned current-run save.
  const persist = new Map();
  ops.persist = {
    register(k, h) { persist.set(k, h); },
    keys: () => [...persist.keys()],
    snapshot() {
      const out = { schema: ops.SCHEMA, version: H.VERSION, clock: { t: clock.t, acc: clock.acc, tick: clock.tick, epochHour: clock.epochHour, epochDay: clock.epochDay }, rng: ops.rng.state(), run: { id: ops.run.id, status: ops.run.status, outcome: ops.run.outcome, cause: ops.run.cause, endedAt: ops.run.endedAt }, seq: { op: opSeq, diag: diagSeq }, parts: {} };
      for (const [k, h] of persist) { try { out.parts[k] = h.save(); } catch (e) { H.error('ops save ' + k, e); throw e; } }
      return out;
    },
    restore(s) {
      if (!s || s.schema !== ops.SCHEMA) throw new Error('save schema ' + (s && s.schema) + ' is not supported (expected ' + ops.SCHEMA + ')');
      Object.assign(clock, s.clock);
      ops.rng.setState(s.rng);
      Object.assign(ops.run, s.run);
      opSeq = s.seq.op; diagSeq = s.seq.diag;
      for (const [k, h] of persist) { if (s.parts[k] !== undefined) { try { h.load(s.parts[k]); } catch (e) { H.error('ops load ' + k, e); throw e; } } }
      H.events.emit('ops-restored', s);
    },
  };
  // Note: core-owned state (operations and diagnostic history) persists like any subsystem.
  ops.persist.register('core', {
    save: () => ({ ops: [...opsList.values()].map((o) => Object.assign({}, o)), diag: diagLog.slice(-400) }),
    load(d) {
      opsList.clear();
      transQ.length = 0;
      for (const o of d.ops || []) { opsList.set(o.id, o); ops.entity.add(o.id, 'handle', ['OP<' + o.kind + '>'], o); if (o.queuedDrop) transQ.push(o); }
      diagLog.length = 0;
      diagLog.push(...(d.diag || []));
    },
  });
  // Note: §12 event history and control positions persist without replay.
  ops.persist.register('events', {
    save: () => ({ seq: evSeq, hist: evHist.slice(-300) }),
    load(d) {
      evSeq = d.seq || 0;
      evHist.length = 0; evById.clear();
      for (const e of d.hist || []) { evHist.push(e); evById.set(e.id, e); }
    },
  });
  ops.persist.register('controls', {
    save: () => Object.fromEntries([...ctlState].map(([k, s]) => [k, { position: s.position, last: s.last, count: s.count }])),
    // Note: restoring positions fires nothing (a resume is not an operator action).
    load(d) { for (const [k, s] of Object.entries(d || {})) ctlState.set(k, Object.assign({ position: null, last: null, count: 0 }, s)); },
  });

  // ------------------------------------------------------------ module: drives world ticks from frames
  H.addModule({
    name: 'ops',
    order: 90,
    label: 'Starting station operations',
    update(dt) {
      if (!ops.worldRunning()) return;
      ops.advance(dt);
    },
  });

  return ops;
})();
} catch (e) { __halcyonFileError("81-ops-core.js", e); } }
