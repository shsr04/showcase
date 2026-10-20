'use strict';
/* ==== 87h-ops-deps.js ==== */
window.__halcyonFile = "87h-ops-deps.js";
{ try {
// Note: OPS.deps is the one dependency registry of the Readings hierarchy (G20.3); an edge {from, to} means "from depends on to".
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('87h-ops-deps: H.ops core missing'); return; }

  // ------------------------------------------------------------ data: roots, naming conventions and subsystem declarations (Q84)
  // Note: the network root and the airlock naming conventions are data; adapters resolve them against the registry.
  // Note: the network root is the one member of the registry group 'net.root', never an id literal.
  const ROOTS = { netGroup: 'net.root' };
  const AIRLOCK = { parts: 'bnd.airlock.{key}', volume: 'atm.lock.{key}' };
  // Note: G21.5 supply walk: an aggregate without its own supply is expanded through these part edges; a lock volume is never a supply (it rides the cabin circuit).
  const PARTS = { via: ['lock part'] };
  const isVolume = (id) => String(id).startsWith(AIRLOCK.volume.replace('{key}', ''));
  // Note: network switches forward traffic without their management host, so their host link is not a dependency.
  const HOST_SKIP = { kinds: ['network'] };
  // Note: a selector matches equipment by sub, iface, group, kind, host (exact or list) and id/label patterns; a list of selectors is an OR.
  // Note: pair 'all' links every match, 'child' links a unit to its named parts (to.id starts with from.id + '.'), 'sibling' links parts of one unit, 'token' links by a shared name token.
  const DECL = {
    water: [
      { from: { group: 'water.masts' }, to: { group: 'water.valves', label: /mist/i }, via: 'misting header opening' },
      { from: [{ group: 'water.masts' }, { group: 'water.valves' }], to: { group: 'water.pumps', label: /irrigation/i }, via: 'irrigation pump pressure' },
      { from: [{ group: 'water.pumps', label: /irrigation/i }, { group: 'water.springs' }, { group: 'water.river' }, { group: 'water.fountains' }], to: { group: 'water.tanks', label: /reservoir/i }, via: 'draws from the garden reservoir' },
      { from: { group: 'water.pumps', label: /transfer/i }, to: { group: 'water.tanks' }, via: 'transfer manifold suction' },
      { from: { iface: 'WTR_PROC' }, to: { group: 'water.tanks', label: /grey/i }, via: 'processor feed (grey water)' },
      { from: { group: 'water.tanks', label: /potable/i }, to: { iface: 'WTR_PROC' }, via: 'make-up from the water processor' },
      { from: { group: 'water.tanks', label: /grey/i }, to: { group: 'water.tanks', label: /condensate/i }, via: 'condensate gravity drain' },
      { from: { group: 'water.tanks', label: /condensate/i }, to: { group: 'lss.stages', iface: 'CHX_DRV', id: /\.chx$/ }, via: 'cabin condensing heat exchanger drain' },
      { from: { iface: 'PIPE_SEG', sub: 'water' }, to: { group: 'water.tanks' }, pair: 'token', via: 'line inventory (tank)' },
    ],
    lifesupport: [
      { from: { group: 'lss.units' }, to: { group: 'lss.stages' }, pair: 'child', via: 'unit stage' },
      { from: { group: 'lss.stages', iface: 'VLV_DRV' }, to: { group: 'lss.stores' }, pair: 'token', tokens: ['n2', 'o2', 'co2'], via: 'makeup or return gas store' },
      { from: { group: 'lss.stages', iface: 'CHX_DRV' }, to: { group: 'lss.stages', iface: 'FAN_DRV' }, pair: 'sibling', via: 'airflow across the coil' },
      { from: { group: 'lss.stages', id: /humidifier$/ }, to: { group: 'water.tanks', label: /potable/i }, via: 'humidifier water (potable)' },
      { from: { group: 'habitat.utilities', label: /galley|hygiene|laundry/i }, to: { group: 'water.tanks', label: /potable/i }, via: 'potable water use' },
      { from: { group: 'fire.mist' }, to: { group: 'water.tanks', label: /reserve water/i }, via: 'mist supply (reserve tank)' },
      { from: { iface: 'GAS_LINE' }, to: { group: 'lss.stores', id: /o2_store$/ }, via: 'oxygen supply' },
      { from: { iface: 'PIPE_SEG', sub: 'lifesupport' }, to: { group: 'lss.stores' }, pair: 'token', tokens: ['n2', 'o2'], via: 'line inventory (store)' },
    ],
    garden: [
      { from: { sub: 'garden', iface: 'GRD_CTL', label: /biome/i }, to: [{ group: 'lighting.other', label: /garden/i }, { sub: 'garden', iface: 'FAN_DRV' }, { sub: 'garden', label: /care robots/i }, { group: 'water.valves' }], via: 'light, air circulation, care and soil water' },
      { from: { sub: 'garden', iface: 'GRD_CTL', label: /crop/i }, to: [{ group: 'lighting.other', label: /crop/i }, { group: 'water.tanks', label: /potable/i }], via: 'grow light and potable irrigation' },
      { from: { sub: 'garden', label: /care robots/i }, to: { group: 'ctl.hosts', sub: 'garden' }, via: 'care routine host' },
    ],
    transport: [
      { from: { group: 'transport.lifts' }, to: { group: 'transport.drives' }, pair: 'child', via: 'car drive' },
    ],
    docking: [
      { from: { sub: 'docking', kind: 'port', id: /^docking\.(.+)$/ }, to: [{ tpl: 'bnd.$1' }, { tpl: 'bnd.$1_outer' }], via: 'port lock and outer hatch seal' },
      { from: { sub: 'docking', kind: 'mechanism' }, to: { sub: 'docking', iface: 'DCK_DRV' }, via: 'collar synchronisation' },
      { from: { sub: 'docking', iface: 'DCK_DRV' }, to: { group: 'bnd.airlocks', hostOf: { sub: 'docking', iface: 'DCK_DRV' } }, via: 'runs the lock cycle' },
    ],
    robotics: [
      { from: { kind: 'robot', iface: 'ROB_SVC' }, to: { ref: 'services.ROBOTS', field: 'bus' }, via: 'charger supply (dock bus)' },
    ],
  };
  // Note: subsystems that need no declaration of their own: the derived adapters cover them (power, network, thermal links, hosts).
  const NO_DEPS = {};

  // ------------------------------------------------------------ helpers
  const has = (v, x) => (Array.isArray(v) ? v.includes(x) : v === x);
  const natKey = (s) => String(s).split(/(\d+)/).map((p, i) => (i % 2 ? +p : p));
  function natCmp(a, b) {
    const x = natKey(a), y = natKey(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      if (x[i] === y[i]) continue;
      if (typeof x[i] === 'number' && typeof y[i] === 'number') return x[i] - y[i];
      return String(x[i]) < String(y[i]) ? -1 : 1;
    }
    return x.length - y.length;
  }
  const codes = (e) => (e.interfaces || []).map((i) => i.code);
  // Note: the host ids of the devices matching a selector, recomputed when the registry size changes.
  const hostCache = new WeakMap();
  function hostsOf(sel) {
    const all = OPS.equip.list(), hit = hostCache.get(sel);
    if (hit && hit.n === all.length) return hit.set;
    const set = new Set(all.filter((x) => matchOne(x, sel)).map((x) => x.host).filter(Boolean));
    hostCache.set(sel, { n: all.length, set });
    return set;
  }
  function matchOne(e, s) {
    if (s.sub !== undefined && !has(s.sub, e.subsystem)) return false;
    if (s.kind !== undefined && !has(s.kind, e.kind)) return false;
    if (s.host !== undefined && !has(s.host, e.host)) return false;
    // Note: hostOf matches devices hosted by the controller of the devices that match the inner selector, so a renamed host keeps its edges.
    if (s.hostOf !== undefined && !hostsOf(s.hostOf).has(e.host)) return false;
    if (s.iface !== undefined && ![].concat(s.iface).some((c) => codes(e).includes(c))) return false;
    if (s.group !== undefined && ![].concat(s.group).some((g) => (e.groups || []).includes(g))) return false;
    if (s.id && !s.id.test(e.id)) return false;
    if (s.label && !s.label.test(e.label || '')) return false;
    return true;
  }
  const words = (e) => new Set(String(e.id + ' ' + (e.label || '')).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const lastSeg = (id) => id.slice(id.lastIndexOf('.') + 1);
  const parentOf = (id) => id.slice(0, id.lastIndexOf('.'));
  function refGet(path) { let o = OPS; for (const k of path.split('.')) { o = o ? o[k] : undefined; } return o; }

  // ------------------------------------------------------------ registry state
  const adapters = new Map();
  const decls = new Map(Object.entries(DECL));
  const pseudoNodes = new Map();
  let problems = [];
  let memo = null, declGen = 0;
  const api = OPS.deps = {
    ROOTS, AIRLOCK, HOST_SKIP, NO_DEPS, natCmp,
    get DECL() { return Object.fromEntries([...decls].map(([k, v]) => [k, v.slice()])); },
    // Note: test hook for the check's mutants (DEPS_MUTANT); never set by the product.
    _mutant: '',
    register(kind, fn) { adapters.set(String(kind), fn); memo = null; declGen++; },
    declare(subsystem, rules) { decls.set(String(subsystem), [].concat(rules || [])); memo = null; declGen++; },
    pseudo: (id) => pseudoNodes.get(id) || null,
    problems: () => (api.edges(), problems.slice()),
    edges, of, dependents, closure, layout, supplyOf,
  };

  // ------------------------------------------------------------ edges (memoised on world-time bucket and registry size, never per frame)
  let lastT = NaN, lastKey = '', lastMut = '';
  function memoKey() {
    const now = OPS.clock && Number.isFinite(OPS.clock.t) ? OPS.clock.t : 0;
    // Note: within one world instant the key is reused, so per-row of()/dependents() calls stay cheap.
    if (now === lastT && memo && lastMut === api._mutant) return lastKey;
    const n = OPS.equip ? OPS.equip.list().length : 0;
    const m = OPS.net && OPS.net.edges ? OPS.net.edges.length : 0;
    lastT = now; lastMut = api._mutant;
    lastKey = Math.floor(now / 30) + ':' + n + ':' + m + ':' + api._mutant + ':' + declGen;
    return lastKey;
  }
  function build() {
    const out = [], seen = new Set(), probs = [];
    pseudoNodes.clear();
    const known = (id) => !!(OPS.equip.get(id) || pseudoNodes.has(id));
    const push = (from, to, kind, via, extra) => {
      if (!from || !to || from === to) return;
      const k = from + '>' + to + '>' + kind;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(Object.assign({ from, to, kind, via: via || '' }, extra || {}));
    };
    const ctx = { OPS, pseudo: (id, d) => { if (!pseudoNodes.has(id)) pseudoNodes.set(id, Object.assign({ id }, d)); }, known };
    for (const [kind, fn] of adapters) {
      let list = [];
      try { list = fn(ctx) || []; } catch (e) { probs.push({ kind, error: String(e && e.message || e) }); continue; }
      for (const x of list) {
        if (!known(x.from) || !known(x.to)) { probs.push({ kind, edge: x.from + ' > ' + x.to, error: 'dangling' }); continue; }
        push(x.from, x.to, x.kind || kind, x.via, x.subsystem ? { subsystem: x.subsystem } : null);
      }
    }
    for (const [sub, rules] of decls) {
      if (api._mutant === 'nowater' && sub === 'water') continue;
      rules.forEach((r, i) => {
        const got = resolveRule(r);
        if (got.error) { probs.push({ kind: 'declared', subsystem: sub, rule: i, error: got.error }); return; }
        for (const [f, t] of got.pairs) push(f, t, 'declared', r.via, { subsystem: sub, rule: i });
      });
    }
    problems = probs;
    return out;
  }
  // Note: a declaration is dangling when a side resolves to no device or a template names a missing device; it is empty when it yields no pair.
  function resolveRule(r) {
    const all = OPS.equip.list((e) => !e.control);
    const pick = (sel) => all.filter((e) => [].concat(sel).some((s) => matchOne(e, s)));
    const froms = pick(r.from);
    if (!froms.length) return { error: 'dangling: from matches no device' };
    const pairs = [];
    for (const ts of [].concat(r.to)) {
      if (ts.tpl) {
        const s = [].concat(r.from).find((x) => x.id);
        for (const f of froms) {
          const m = s && s.id.exec(f.id);
          const id = m ? ts.tpl.replace(/\$(\d)/g, (_, k) => m[+k] || '') : ts.tpl;
          if (!OPS.equip.get(id)) return { error: 'dangling: ' + id + ' is not a device' };
          pairs.push([f.id, id]);
        }
        continue;
      }
      if (ts.ref) {
        const tab = refGet(ts.ref);
        if (!tab) return { error: 'dangling: ' + ts.ref + ' missing' };
        for (const f of froms) {
          const row = tab[f.id], id = row && row[ts.field];
          if (!id) continue;
          if (!OPS.equip.get(id)) return { error: 'dangling: ' + id + ' is not a device' };
          pairs.push([f.id, id]);
        }
        continue;
      }
      const tos = pick(ts);
      if (!tos.length) return { error: 'dangling: to matches no device' };
      for (const f of froms) for (const t of tos) {
        if (f.id === t.id) continue;
        const p = r.pair || 'all';
        if (p === 'child' && !t.id.startsWith(f.id + '.')) continue;
        if (p === 'sibling' && parentOf(f.id) !== parentOf(t.id)) continue;
        if (p === 'token') {
          const fw = words(f);
          if (r.tokens) { const tw = words(t); if (!r.tokens.some((k) => fw.has(k) && tw.has(k))) continue; }
          else if (!fw.has(lastSeg(t.id).toLowerCase()) && !String(f.id).includes('.' + lastSeg(t.id) + '_')) continue;
        }
        pairs.push([f.id, t.id]);
      }
    }
    if (!pairs.length) return { error: 'empty: declaration yields no dependency' };
    return { pairs };
  }
  function edges(opts) {
    if (!OPS.equip) return [];
    const key = memoKey();
    if (!memo || memo.key !== key || (opts && opts.fresh)) memo = { key, list: build(), by: null };
    const kinds = opts && opts.kinds;
    return kinds ? memo.list.filter((e) => kinds.includes(e.kind)) : memo.list;
  }
  function index() {
    edges();
    if (!memo.by) {
      const of = new Map(), dep = new Map();
      for (const e of memo.list) {
        if (!of.has(e.from)) of.set(e.from, []);
        if (!dep.has(e.to)) dep.set(e.to, []);
        of.get(e.from).push(e); dep.get(e.to).push(e);
      }
      memo.by = { of, dep };
    }
    return memo.by;
  }
  function of(id) { return OPS.equip ? (index().of.get(id) || []).slice() : []; }
  function dependents(id) { return OPS.equip ? (index().dep.get(id) || []).slice() : []; }
  // Note: scope ids plus what they rely on, up to depth steps; extra lists the ids added by the closure.
  function closure(ids, depth, opts) {
    const d = Number.isFinite(depth) ? depth : 4;
    const inSet = new Set(ids), order = [...ids];
    let front = [...ids];
    for (let k = 0; k < d && front.length; k++) {
      const next = [];
      for (const id of front) for (const e of of(id)) {
        if (opts && opts.kinds && !opts.kinds.includes(e.kind)) continue;
        if (!inSet.has(e.to)) { inSet.add(e.to); order.push(e.to); next.push(e.to); }
      }
      front = next;
    }
    const es = (OPS.equip ? edges() : []).filter((e) => inSet.has(e.from) && inSet.has(e.to) && (!opts || !opts.kinds || opts.kinds.includes(e.kind)));
    return { nodes: order, edges: es, extra: order.slice(ids.length) };
  }

  // Note: supply of any equipment (G21.5): its own power edges, else those of its parts; returns {target, parts, circuits, breakers [{id, circuits, parts}]} or null.
  function supplyOf(id) {
    if (!OPS.equip || !id) return null;
    const parts = [], circuits = [], by = new Map(), seen = new Set();
    const walk = (cur, depth) => {
      if (seen.has(cur) || depth > 3) return;
      seen.add(cur);
      const pw = of(cur).filter((e) => e.kind === 'power');
      if (pw.length) {
        if (cur !== id) parts.push(cur);
        for (const e of pw) {
          if (!circuits.includes(e.to)) circuits.push(e.to);
          const f = of(e.to).find((x) => x.via === 'feeder breaker');
          if (!f) continue;
          if (!by.has(f.to)) by.set(f.to, { id: f.to, circuits: [], parts: [] });
          const b = by.get(f.to);
          if (!b.circuits.includes(e.to)) b.circuits.push(e.to);
          if (!b.parts.includes(cur)) b.parts.push(cur);
        }
        return;
      }
      for (const e of of(cur)) if (PARTS.via.includes(e.via) && !isVolume(e.to)) walk(e.to, depth + 1);
    };
    walk(id, 0);
    return by.size ? { target: id, parts, circuits, breakers: [...by.values()] } : null;
  }

  // ------------------------------------------------------------ layout (pure): Tarjan SCC, longest-path layering, stable natural sort
  function layout(nodes, es, order) {
    const mut = api._mutant;
    const list = (nodes || []).map((n, i) => (typeof n === 'string' ? { id: n, idx: i } : Object.assign({}, n, { idx: i })));
    const pos = new Map();
    for (const n of list) if (!pos.has(n.id)) pos.set(n.id, n);
    const ids = [...pos.keys()];
    const adj = new Map(ids.map((id) => [id, []]));
    for (const e of es || []) {
      let a = e.from, b = e.to;
      if (mut === 'nodir' && natCmp(a, b) > 0) { const t = a; a = b; b = t; }
      if (a !== b && adj.has(a) && adj.has(b)) adj.get(a).push(b);
    }
    // Note: iterative Tarjan keeps deep chains off the call stack.
    const comp = new Map(), low = new Map(), num = new Map(), stack = [], on = new Set();
    let counter = 0, nc = 0;
    for (const root of ids) {
      if (num.has(root)) continue;
      const work = [[root, 0]];
      num.set(root, counter); low.set(root, counter); counter++; stack.push(root); on.add(root);
      while (work.length) {
        const top = work[work.length - 1], v = top[0], nb = adj.get(v);
        if (top[1] < nb.length) {
          const w = nb[top[1]++];
          if (!num.has(w)) { num.set(w, counter); low.set(w, counter); counter++; stack.push(w); on.add(w); work.push([w, 0]); }
          else if (on.has(w)) low.set(v, Math.min(low.get(v), num.get(w)));
          continue;
        }
        work.pop();
        if (work.length) { const u = work[work.length - 1][0]; low.set(u, Math.min(low.get(u), low.get(v))); }
        if (low.get(v) === num.get(v)) {
          let w;
          do { w = stack.pop(); on.delete(w); comp.set(w, mut === 'noscc' ? nc++ : nc); } while (w !== v);
          if (mut !== 'noscc') nc++;
        }
      }
    }
    const members = new Map();
    for (const id of ids) { const c = comp.get(id); if (!members.has(c)) members.set(c, []); members.get(c).push(id); }
    const cAdj = new Map([...members.keys()].map((c) => [c, new Set()]));
    const indeg = new Map([...members.keys()].map((c) => [c, 0]));
    for (const [a, nb] of adj) for (const b of nb) {
      const ca = comp.get(a), cb = comp.get(b);
      if (ca === cb || cAdj.get(ca).has(cb)) continue;
      cAdj.get(ca).add(cb); indeg.set(cb, indeg.get(cb) + 1);
    }
    // Note: level(c) = 0 when nothing depends on c, else 1 + the deepest level among its dependents (longest path).
    const level = new Map();
    const q = [...members.keys()].filter((c) => indeg.get(c) === 0);
    for (const c of q) level.set(c, 0);
    const left = new Map(indeg);
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      for (const d of cAdj.get(c)) {
        const cand = level.get(c) + 1;
        if (!level.has(d)) level.set(d, cand);
        else level.set(d, mut === 'shortest' ? Math.min(level.get(d), cand) : Math.max(level.get(d), cand));
        left.set(d, left.get(d) - 1);
        if (left.get(d) === 0) q.push(d);
      }
    }
    for (const c of members.keys()) if (!level.has(c)) level.set(c, 0);
    const ord = new Map((order || []).map((s, i) => [s, i]));
    const subOf = (n) => n.subsystem !== undefined ? n.subsystem : (OPS.equip && OPS.equip.get(n.id) ? OPS.equip.get(n.id).subsystem : (pseudoNodes.get(n.id) || {}).subsystem || null);
    const rows = ids.map((id) => {
      const n = pos.get(id), c = comp.get(id), m = members.get(c);
      const scc = m.length > 1 ? m.slice().sort(natCmp)[0] : null;
      return Object.assign({}, n, { id, level: level.get(c), scc, subsystem: subOf(n), deps: adj.get(id).length });
    });
    const so = (r) => (ord.has(r.subsystem) ? ord.get(r.subsystem) : ord.size);
    rows.sort(mut === 'idsort'
      ? (a, b) => a.level - b.level || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      : (a, b) => a.level - b.level || so(a) - so(b) || natCmp(a.id, b.id) || a.idx - b.idx);
    return rows;
  }

  // ------------------------------------------------------------ adapters derived from existing data
  const eq = (id) => OPS.equip.get(id);
  const plain = (id) => { const e = eq(id); return !!(e && !e.control); };
  // Note: power: load -> circuit -> feeder breaker -> bus (declared supply structure, not live state).
  api.register('power', (c) => {
    const P = OPS.power; if (!P || !P.loadCircuits) return [];
    const out = [], lc = P.loadCircuits(), busOf = new Map();
    for (const b of OPS.equip.group('power.buses')) busOf.set(lastSeg(b), b);
    for (const [load, cid] of Object.entries(lc)) {
      if (!plain(load) || !cid) continue;
      const ci = P.circuit(cid); if (!ci) continue;
      c.pseudo(cid, { kind: 'circuit', label: 'Circuit ' + ci.bus + ' ' + ci.name, subsystem: 'power' });
      out.push({ from: load, to: cid, via: 'supplied by' });
      if (ci.feeder && eq(ci.feeder)) out.push({ from: cid, to: ci.feeder, via: 'feeder breaker' });
      const bus = busOf.get(ci.bus);
      if (ci.feeder && bus) out.push({ from: ci.feeder, to: bus, via: 'fed from bus' });
    }
    return out;
  });
  // Note: host: a device depends on the controller that hosts it.
  api.register('host', () => OPS.equip.list((e) => !e.control && e.host && e.host !== e.id && plain(e.host) && !HOST_SKIP.kinds.includes(e.kind)).map((e) => ({ from: e.id, to: e.host, via: 'hosted by' })));
  // Note: network role tiers (leaf -> hub): network switches 0, controllers 1, devices 2, terminals 3; a link between tiers points to the lower tier.
  const TIER = { network: 0, controller: 1, device: 2, terminal: 3 };
  const tierOf = (id) => {
    const e = eq(id);
    if (!e) return TIER.terminal;
    if (e.kind === 'network') return TIER.network;
    return e.kind === 'controller' || codes(e).some((k) => k === 'NET_CTL' || k === 'CTL_HOST') ? TIER.controller : TIER.device;
  };
  // Note: inside one tier the hop distance to the root decides (far -> near); equal distance is a peer link and carries no dependency.
  api.register('net', (c) => {
    const N = OPS.net; if (!N || !N.edges) return [];
    const ok = (id) => plain(id) || (OPS.term && OPS.term.get(id));
    const bfs = (keep) => {
      const nb = new Map();
      for (const e of N.edges) {
        if (!ok(e.a) || !ok(e.b) || !keep(e.a) || !keep(e.b)) continue;
        if (!nb.has(e.a)) nb.set(e.a, []); if (!nb.has(e.b)) nb.set(e.b, []);
        nb.get(e.a).push(e.b); nb.get(e.b).push(e.a);
      }
      const roots = OPS.equip.group(ROOTS.netGroup).slice();
      const dist = new Map(roots.map((r) => [r, 0])), q = roots;
      for (let i = 0; i < q.length; i++) for (const w of nb.get(q[i]) || []) if (!dist.has(w)) { dist.set(w, dist.get(q[i]) + 1); q.push(w); }
      return dist;
    };
    const dHub = bfs((id) => tierOf(id) === TIER.network), dAll = bfs(() => true);
    const out = [];
    for (const e of N.edges) {
      if (!ok(e.a) || !ok(e.b)) continue;
      const ta = tierOf(e.a), tb = tierOf(e.b);
      let f, t;
      if (ta !== tb) [f, t] = ta > tb ? [e.a, e.b] : [e.b, e.a];
      else {
        const d = ta === TIER.network ? dHub : dAll;
        if (!d.has(e.a) || !d.has(e.b) || d.get(e.a) === d.get(e.b)) continue;
        [f, t] = d.get(e.a) > d.get(e.b) ? [e.a, e.b] : [e.b, e.a];
      }
      for (const id of [f, t]) if (!plain(id)) { const tm = OPS.term.get(id); c.pseudo(id, { kind: 'terminal', label: (tm && tm.label) || id, subsystem: (tm && tm.subsystem) || null }); }
      out.push({ from: f, to: t, via: 'network link' });
    }
    return out;
  });
  // Note: thermal: loop -> its members and controller; members -> controller; controller -> its control-link slots.
  api.register('thermal', () => {
    const out = [];
    for (const l of OPS.equip.list((e) => !e.control && e.relations && e.relations.controller)) {
      const ctl = l.relations.controller;
      if (plain(ctl)) out.push({ from: l.id, to: ctl, via: 'loop controller' });
      for (const m of l.relations.members || []) {
        if (m === ctl || !plain(m)) continue;
        out.push({ from: l.id, to: m, via: 'loop member' });
        if (plain(ctl)) out.push({ from: m, to: ctl, via: 'commanded by' });
      }
    }
    const SL = OPS.services && OPS.services.SLOTS;
    for (const [sid, s] of Object.entries(SL || {})) if (s.controller && plain(s.controller) && plain(sid)) out.push({ from: s.controller, to: sid, via: 'control link (' + (s.role || 'link') + ')' });
    return out;
  });
  // Note: slot: a control-link slot carries its link through the installed module.
  api.register('slot', () => {
    const S = OPS.services; if (!S || !S.SLOTS || !S.linkRecord) return [];
    const out = [];
    for (const sid of Object.keys(S.SLOTS)) { const r = S.linkRecord(sid); if (r && r.module && plain(sid) && plain(r.module)) out.push({ from: sid, to: r.module, via: 'installed module' }); }
    return out;
  });
  // Note: airlock: the sequencer card and the lock volume depend on the lock's hatches, valves and pump; the card reads the volume.
  api.register('airlock', () => {
    const A = OPS.atmo; if (!A || !A.lockKeys) return [];
    const out = [];
    for (const k of A.lockKeys()) {
      const v = A.lock(k), card = v && v.id, vol = AIRLOCK.volume.replace('{key}', k);
      const parts = OPS.equip.group(AIRLOCK.parts.replace('{key}', k)).filter(plain);
      for (const p of parts) { if (plain(card)) out.push({ from: card, to: p, via: 'lock part' }); if (plain(vol)) out.push({ from: vol, to: p, via: 'lock part' }); }
      if (plain(card) && plain(vol)) out.push({ from: card, to: vol, via: 'lock volume' });
    }
    return out;
  });
  // Note: route (G21.5): a robot depends on every boundary, airlock hatch and lane gate its route profile passes (route graph), never on a label pattern.
  api.register('route', () => {
    const S = OPS.services; if (!S || !S.routeBoundaries) return [];
    const out = [], VIA = { boundary: 'door on its route', hatch: 'airlock hatch on its route', gate: 'lane gate on its route' };
    for (const b of S.routeBoundaries()) for (const r of b.robots) {
      if (!plain(r)) continue;
      if (plain(b.id)) out.push({ from: r, to: b.id, via: VIA[b.kind] });
      if (b.lock && plain(b.lock)) out.push({ from: r, to: b.lock, via: 'airlock on its route' });
    }
    return out;
  });
  // Note: robot: a robot returns to its dock (a route node, not equipment).
  api.register('dock', (c) => {
    const S = OPS.services; if (!S || !S.ROBOTS) return [];
    const out = [];
    for (const [id, r] of Object.entries(S.ROBOTS)) {
      if (!plain(id) || !r.dock) continue;
      const n = S.NODES && S.NODES[r.dock];
      if (!n) continue;
      c.pseudo(r.dock, { kind: 'dock', label: n.label || r.dock, subsystem: eq(id).subsystem });
      out.push({ from: id, to: r.dock, via: 'dock' });
    }
    return out;
  });
})();
} catch (e) { H.error('87h-ops-deps.js', e); } }
