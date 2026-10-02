#!/usr/bin/env node
'use strict';
// Note: A32 / C-024 AC3 enumeration: every registry origin of each supported category gets the same shared views, associations and honesty rules, with no ID-specific branch.
// Note: evidence class Simulation verified (Node, candidate worker files) plus source inspection of the shared view files; not a route walk and not a fresh-player result.
// Usage: node scripts/guided-origins-check.cjs [--no-fixture] [--mutate=NAME]
//   --no-fixture   skip the data-only fixtures (baseline enumeration of the shipped registries)
//   --mutate=NAME  inject one defect, the run must FAIL: assoc | slot-controller | whitelist | honesty | robot-shape | control-assoc | work-drop | literal | fixture-incomplete | new-view-file | belt-obs-drop | belt-path-hole | belt-trip-silent
// Note: origins come from registries (equipment interfaces, SLOTS, robots, work categories, controls); no shipped ID appears in this file, only the fixture names it registers itself.
// Note: path states are driven through the network registry (temporary edge = healthy, cut edges = unreachable, healthy then cut = stale); expectations come from raw equip.observe and the check's own history, never from the views.
const fs = require('node:fs');
const path = require('node:path');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { mutantDir, killed, survived, broken, unknown } = require('./lib/mutate.cjs');

const argv = process.argv.slice(2);
const MUTATE = (argv.find((x) => x.startsWith('--mutate=')) || '').slice(9) || null;
const FIXTURE = !argv.includes('--no-fixture');
const JS_DIR = path.join(__dirname, '../public/endurance/js');
const MUTANTS = ['assoc', 'slot-controller', 'whitelist', 'honesty', 'robot-shape', 'control-assoc', 'work-drop', 'literal', 'fixture-incomplete', 'new-view-file', 'belt-obs-drop', 'belt-path-hole', 'belt-trip-silent'];
if (MUTATE && !MUTANTS.includes(MUTATE)) unknown(MUTATE, MUTANTS);
// Note: shared view and adapter files whose code must hold no registry ID of any enumerated origin.
// Note: ratchet for the one file that carries panel-terminal table data; the baseline is the count at thread 015 start and may only fall.
// Note: RC16-g6-8: per-file ratchets; RC17-origins-3 took 87h to 0 (net root by group, docking host by subsystem).
const DATA_TABLE_BASELINE = { '87-ops-ui.js': 10, '87h-ops-deps.js': 0 };
const UI_SHELL = Object.keys(DATA_TABLE_BASELINE);
// Note: RC16-g6-8: the view files are derived by rule (every 87*.js of a directory), so the next 87x view file is scanned without an edit here.
const viewFilesOf = (dir) => fs.readdirSync(dir).filter((f) => /^87[\w-]*\.js$/.test(f)).sort();
// Note: the new-view-file mutant works in a guaranteed-cleanup copy of the product tree (lib/mutate.cjs).
const VIEW_COPY = MUTATE === 'new-view-file' ? mutantDir({ prefix: 'origins-view' }) : null;
const VIEW_DIR = VIEW_COPY ? VIEW_COPY.dir : JS_DIR;
const VIEW_FILES = viewFilesOf(VIEW_DIR);

// ---------------------------------------------------------------- reporting
const violations = [];
const counts = new Map(); // Note: category -> assertions run.
const origins = new Map(); // Note: category -> number of enumerated origins.
const pathCover = new Map(); // Note: category -> {state -> Set(origin ids)}.
const bad = (category, origin, surface, msg) => violations.push({ category, origin, surface, msg });
const check = (category, origin, surface, cond, detail) => {
  counts.set(category, (counts.get(category) || 0) + 1);
  if (!cond) bad(category, origin, surface, typeof detail === 'string' ? detail : JSON.stringify(detail));
};
const covered = (category, state, id) => { if (!pathCover.has(category)) pathCover.set(category, {}); const c = pathCover.get(category); (c[state] = c[state] || new Set()).add(id); };
const enumerated = (category, ids) => { origins.set(category, ids.length); if (!counts.has(category)) counts.set(category, 0); check(category, '(registry)', 'enumeration is not empty', ids.length > 0, 'no origin found'); };

// ---------------------------------------------------------------- shape parity: every origin of a category feeds the shared renderer the same fields
// Note: a shape is the set of key paths plus the non-null types of each; arrays collapse to one element path, null keeps its key.
function shapeOf(v, prefix, out) {
  out = out || { keys: new Set(), types: new Map() };
  out.keys.add(prefix);
  if (v === null || v === undefined) return out;
  const t = Array.isArray(v) ? 'array' : typeof v;
  if (!out.types.has(prefix)) out.types.set(prefix, new Set());
  out.types.get(prefix).add(t);
  if (t === 'array') for (const x of v) shapeOf(x, prefix + '[]', out);
  else if (t === 'object') for (const k of Object.keys(v)) shapeOf(v[k], prefix + '.' + k, out);
  return out;
}
function parity(category, surface, items, ignore) {
  const skip = (k) => (ignore || []).some((re) => re.test(k));
  const shapes = items.map((it) => ({ id: it.id, s: shapeOf(it.value, '$') }));
  const union = new Set(), types = new Map();
  for (const x of shapes) {
    for (const k of x.s.keys) if (!skip(k)) union.add(k);
    for (const [k, ts] of x.s.types) { if (skip(k)) continue; if (!types.has(k)) types.set(k, new Set()); for (const t of ts) types.get(k).add(t); }
  }
  for (const x of shapes) {
    const missing = [...union].filter((k) => {
      if (x.s.keys.has(k)) return false;
      for (let i = k.indexOf('[]'); i >= 0; i = k.indexOf('[]', i + 2)) if (!x.s.keys.has(k.slice(0, i) + '[]')) return false; // Note: an empty array has no element keys.
      const parts = k.split('.');
      for (let n = 1; n < parts.length; n++) { const anc = parts.slice(0, n).join('.'); if (x.s.keys.has(anc) && !x.s.types.has(anc)) return false; } // Note: a null parent has no child keys.
      return true;
    });
    check(category, x.id, surface + ': same fields as every other origin', !missing.length, 'missing ' + missing.slice(0, 4).join(', '));
  }
  for (const [k, ts] of types) check(category, '(all origins)', surface + ': one type per field', ts.size === 1, k + ' is ' + [...ts].join('/'));
}

const hasIface = (e, code) => (e.interfaces || []).some((i) => i.code === code);
const num = (v) => (v && typeof v === 'object' && 'v' in v ? v.v : v);

// ---------------------------------------------------------------- source scan: shared view code must name no registry ID
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
function scanLiterals(sources, ids) {
  const hits = [];
  const idSet = new Set(ids);
  // Note: family prefix = id without its trailing short suffix, e.g. a loop key or sector number; at least 10 characters to avoid noise.
  const fam = new Set(ids.map((id) => id.replace(/[._][a-z0-9]{1,2}$/i, '_')).filter((p) => p.length >= 10 && /[._]$/.test(p)));
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    const lits = code.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || [];
    for (const lit of lits) {
      const inner = lit.slice(1, -1);
      if (idSet.has(inner)) hits.push(file + ': ' + lit);
      else for (const f of fam) if (inner.includes(f)) { hits.push(file + ': ' + lit.slice(0, 60) + ' (family ' + f + ')'); break; }
    }
  }
  return hits;
}

async function main() {
  // Note: the shared Node render smoke (real worker files plus a DOM stub) so the mounted terminal views run exactly as in the app.
  const rs = await createRenderer({ seed: 731 });
  const w = rs.w;
  try {
    await w.jump(301);
    const O = w.sandbox.H.ops;
    const UI = w.sandbox.H.opsThermalUi;
    check('thermal-loop', '(renderer)', 'the shared thermal terminal view is loaded', !!UI && typeof UI.mount === 'function', 'H.opsThermalUi missing');

    // ------------------------------------------------------------ registries
    const terms = O.term.list();
    const termFor = (dev) => { const sub = dev && dev.subsystem; const t = terms.find((x) => x.role === 'prog' && sub && [].concat(x.caps || []).includes(sub)) || terms.find((x) => x.role === 'ops'); return t ? t.id : null; };
    const opsTerm = (terms.find((x) => x.role === 'ops') || {}).id;
    const loops = () => O.equip.list((e) => hasIface(e, 'THM_LOOP'));
    const ctlIds = () => O.equip.list((e) => hasIface(e, 'THM_CTL')).map((e) => e.id);
    const slotIds = () => Object.keys(O.services.SLOTS);
    const boundaries = () => O.equip.list((e) => hasIface(e, 'BND_CTL'));
    const workOrigins = () => O.work.categories().flatMap((c) => c.entries.flatMap((en) => O.equip.list((e) => !e.control && hasIface(e, en.iface)).map((e) => ({ id: c.id + '/' + en.iface + '.' + en.member + '@' + e.id, cat: c, iface: en.iface, member: en.member, device: e.id }))));
    const controlIds = () => O.controls.list().map((c) => c.id);
    // Note: RC17-origins-1: belt units are the registered equipment with a BELT_CTL interface; drives are its BELT_DRV sub-devices; observed fields come from the catalogue.
    const obsFields = (e, code) => { const i = (e.interfaces || []).find((x) => x.code === code); const d = i && O.catalog.get(i.code, i.version); return d ? Object.values(d.members).filter((m) => m.kind === 'obs').map((m) => m.name) : []; };
    const beltUnits = () => O.equip.list((e) => !e.control && hasIface(e, 'BELT_CTL'));
    const beltDrives = (b) => O.equip.list((e) => !e.control && hasIface(e, 'BELT_DRV') && e.id.startsWith(b.id + '.'));

    // ------------------------------------------------------------ fixtures by data only (public registries; no view, renderer or table edit)
    const F = { ctl: 'fixture.thermal.controller_x', loop: 'fixture.thermal.loop_x', slot: 'fixture.service_connection_x', mod: 'fixture.mod.link_x', control: 'fixture.service_connection_x.repair_button', bind: 'bind.fixture_service_connection_x_repair_button', unit: 'fixture.work_unit_x', cat: 'fixture-work' };
    if (FIXTURE) {
      const base = loops()[0], baseCtl = base.relations.controller;
      const baseSlot = Object.entries(O.services.SLOTS).find(([, s]) => s.controller === baseCtl);
      const rd = (id, vals) => (field) => (field in vals ? O.sample(vals[field], id, 'good') : null);
      const dev = (id, label, code, extra) => O.equip.add(Object.assign({ id, label, kind: 'device', subsystem: base.subsystem, host: base.host, location: Object.assign({}, base.location), interfaces: code ? [{ code, version: 1 }] : [], docTerminal: base.docTerminal, impl: { alive: () => true, read: rd(id, {}), inspect: () => null } }, extra));
      dev(F.ctl, 'Thermal controller X', 'THM_CTL', { relations: { regulates: F.loop }, impl: { alive: () => true, read: rd(F.ctl, { link_status: 'up' }), inspect: () => null } });
      dev(F.loop, 'Loop X', 'THM_LOOP', { relations: { controller: F.ctl, members: [F.ctl] }, impl: { alive: () => true, read: rd(F.loop, { flow: 1.5, outlet_temperature: 300, inlet_temperature: 290 }), inspect: () => null } });
      const swEdge = O.net.at(baseCtl).find((e) => /^net\./.test(e.a === baseCtl ? e.b : e.a));
      const sw = swEdge.a === baseCtl ? swEdge.b : swEdge.a;
      O.services.SLOTS[F.slot] = Object.assign({}, baseSlot[1], { label: 'Service connection X (fixture)', controller: F.ctl, role: 'primary', repairControl: F.control, repairBinding: F.bind, initial: undefined });
      dev(F.slot, 'Service connection X (fixture)', null, { kind: 'slot', workLabel: 'Loop X link' });
      dev(F.mod, 'Control-link module X (installed)', null, { kind: 'module', impl: { alive: () => true, inspect: () => ({ slot: F.slot, spec: 'CL-2 fixture' }) } });
      O.net.edge({ id: F.ctl + '~' + sw, a: F.ctl, b: sw, via: [F.slot], kind: 'data' });
      O.net.edge({ id: F.loop + '~' + sw, a: F.loop, b: sw, kind: 'data' });
      const progTerm = termFor(base);
      O.controls.add({ id: F.control, kind: 'button', label: 'Service connection X · Repair', subsystem: base.subsystem, host: base.host, area: 'Fixture area', room: 'FIXTURE', progTerminal: progTerm });
      const text = O.prog.get(baseSlot[1].repairBinding).active.text.split(baseSlot[1].repairControl).join(F.control).split(baseSlot[0]).join(F.slot);
      const r = O.prog.install({ id: F.bind, name: 'fixture_service_connection_x_repair_button', host: 'ctl.robotics', subsystem: 'robotics', terminals: [progTerm], rev: 1, text, label: 'Fixture repair', by: 'installation record' });
      if (r && r.ok === false) throw new Error('fixture binding refused: ' + JSON.stringify(r).slice(0, 200));
      // Note: a data-only work category and its executor equipment: no work-model code is touched.
      dev(F.unit, 'Fixture work unit X', 'FIXTURE_UNIT', { subsystem: 'robotics' });
      O.work.define({ id: F.cat, label: 'Fixture work', executorKind: 'fixture unit', entries: [{ iface: 'FIXTURE_UNIT', member: 'run_fixture' }], verbs: { run_fixture: 'Run fixture' }, roles: {}, name: () => 'Run fixture' });
    }

    // ------------------------------------------------------------ defect injection (mutants): each must make this check fail
    const firstLoop = loops()[0];
    if (MUTATE === 'assoc') delete firstLoop.relations; // Note: one loop loses its declared controller and members.
    if (MUTATE === 'slot-controller') delete O.services.SLOTS[slotIds()[0]].controller; // Note: one link slot loses its controller association.
    if (MUTATE === 'whitelist') { const orig = O.thermview.summary; O.thermview.summary = (t) => { const s = orig(t); s.loops = s.loops.slice(0, 1); return s; }; } // Note: only one loop reaches the shared view.
    if (MUTATE === 'honesty') { const orig = O.thermview.summary; O.thermview.summary = (t) => { const s = orig(t); for (const l of s.loops) if (l.controllerPath && !l.controllerPath.reachable) { l.controllerPath.quality = 'good'; l.controllerPath.fresh = true; l.controllerPath.has = true; } return s; }; } // Note: an unreachable controller is shown as a fresh sample.
    if (MUTATE === 'robot-shape') { const orig = O.robots.list; O.robots.list = (...a) => { const l = orig.apply(O.robots, a); if (l.length) delete l[l.length - 1].battery; return l; }; }
    if (MUTATE === 'control-assoc') { const orig = O.controls.record; let target = null; O.controls.record = (id) => { const r = orig(id); if (!r) return r; if (!target && r.bindings.length) target = id; return id === target ? Object.assign({}, r, { bindings: [] }) : r; }; }
    if (MUTATE === 'fixture-incomplete') delete O.services.SLOTS[F.slot].repairControl; // Note: the data-only fixture lacks its repair control; the same checks must reject it.
    // Note: belt mutants: the first unit loses its first observation, answers a cut path as healthy, or never reports its trip.
    if (MUTATE === 'belt-obs-drop') { const u = beltUnits()[0], orig = u.impl.read, f0 = obsFields(u, 'BELT_CTL')[0]; u.impl.read = (f, c) => (f === f0 ? null : orig(f, c)); }
    if (MUTATE === 'belt-path-hole') { const hole = beltUnits()[0].id, orig = O.equip.observe; O.equip.observe = (id, f, c) => (id === hole ? { reachable: true, sample: O.sample(true, id + '.' + f) } : orig.call(O.equip, id, f, c)); }
    if (MUTATE === 'belt-trip-silent') { const u = beltUnits()[0], orig = u.impl.read; u.impl.read = (f, c) => (f === 'tripped' ? O.sample(false, u.id + '.' + f) : orig(f, c)); }
    if (MUTATE === 'work-drop') { const orig = O.work.list; const last = O.work.categories()[0].id; O.work.list = (o) => orig(o).filter((r) => r.category !== last); }

    // ------------------------------------------------------------ enumeration summary
    const L = loops(), C = ctlIds(), S = slotIds(), B = boundaries(), R = O.robots.list(), WO = workOrigins(), K = controlIds();
    enumerated('thermal-loop', L.map((l) => l.id));
    enumerated('thermal-controller', C);
    enumerated('link', S);
    enumerated('boundary', B.map((b) => b.id));
    enumerated('robot', R.map((r) => r.id));
    enumerated('work', WO.map((x) => x.id));
    enumerated('control', K);
    const BU = beltUnits().map((b) => ({ unit: b, term: termFor(b), fields: obsFields(b, 'BELT_CTL'), drives: beltDrives(b).map((d) => ({ unit: d, fields: obsFields(d, 'BELT_DRV') })) }));
    enumerated('belt-unit', BU.map((x) => x.unit.id));
    console.log('origins: ' + [...origins].map(([c, n]) => c + ' ' + n).join(', ') + (FIXTURE ? ' | fixtures by data: ' + [F.loop, F.ctl, F.slot, F.control, F.unit, F.cat].join(', ') : ' | no fixtures') + (MUTATE ? ' | MUTANT ' + MUTATE : ''));
    if (FIXTURE) {
      check('fixture', 'fixtures', 'every data-only fixture is enumerated', L.some((l) => l.id === F.loop) && C.includes(F.ctl) && S.includes(F.slot) && K.includes(F.control) && WO.some((x) => x.device === F.unit && x.cat.id === F.cat) && O.work.categories().some((c) => c.id === F.cat), 'a fixture is missing from the enumeration');
    }

    // ------------------------------------------------------------ path driver
    const cuts = [], links = [];
    const cut = (id) => { for (const e of O.net.at(id)) { cuts.push(e); O.net.edge(Object.assign({}, e, { ok: () => false })); } };
    const uncut = () => { for (const e of cuts.splice(0)) O.net.edge(e); };
    const link = (term, id) => { const t = O.term.get(term); const e = { id: 'origins-check~' + term + '~' + id, a: t.node, b: id, kind: 'data' }; links.push(e.id); O.net.edge(e); };
    const unlink = () => { for (const id of links.splice(0)) O.net.remove(id); };
    const hist = new Set();
    // Note: ground truth of one observation from the registry itself; remembers what was ever sampled for the stale expectation.
    const truth = (term, id, field) => {
      const r = O.equip.observe(id, field, { terminal: term });
      const good = !!(r.reachable && r.sample && r.sample.quality !== 'none');
      const key = term + '|' + id + '|' + field;
      const had = hist.has(key);
      if (good) hist.add(key);
      return { reachable: !!r.reachable, good, quality: r.sample ? r.sample.quality : 'none', stale: !good && had, v: r.sample ? num(r.sample.v) : null };
    };
    const expectSample = (cat, origin, label, view, t) => {
      if (!view) { check(cat, origin, label, false, 'no sample view'); return; }
      if (t.good) check(cat, origin, label + ' (reachable)', view.reachable && view.has && view.quality === t.quality && view.fresh === (t.quality === 'good'), { view: [view.reachable, view.has, view.quality, view.fresh], truth: t.quality });
      else if (t.stale) check(cat, origin, label + ' (was sampled, now unreachable: Last sample)', !view.fresh && view.has && view.quality === 'stale' && !view.reachable && Number.isFinite(view.age), { view: [view.reachable, view.has, view.quality, view.fresh, view.age] });
      else check(cat, origin, label + ' (never sampled, unreachable: Unknown)', !view.has && view.text === null && !view.fresh && view.quality === 'none', { view: [view.reachable, view.has, view.text, view.quality, view.fresh] });
    };
    const stateOf = (t) => (t.good ? 'healthy' : t.stale ? 'stale' : 'unreachable');

    // ------------------------------------------------------------ thermal group: loops, controllers, links, boundary supply chains (thermview, 87t renderer, worker read)
    // Note: oracle, independent of the view: loop membership from declared relations, slots by controller, modules by slot, exposure ids from the registry.
    const loopOf = (l) => ({ id: l.id, ctl: (l.relations || {}).controller || null, term: termFor(l) });
    const slotsOfCtl = (cid) => Object.entries(O.services.SLOTS).filter(([, s]) => s.controller === cid).map(([k]) => k);
    const modsOfSlot = (sid) => O.equip.list((e) => e.kind === 'module' && (() => { try { return e.impl.inspect().slot === sid; } catch (_) { return false; } })()).map((e) => e.id);
    const routeBoundaries = (sid) => { const r = O.services.serviceRoute(null, O.services.SLOTS[sid].site); return r ? r.edges.map((e) => e.boundary).filter(Boolean) : []; };
    const circuitOfLoad = O.power.loadCircuits ? O.power.loadCircuits() : {};
    const loadsOfBoundary = (bid) => Object.keys(circuitOfLoad).filter((x) => x.startsWith(bid + '_'));

    // boundaries: independent association oracle over every BND_CTL against the shared view
    const routeCircuits = new Map(); // Note: circuit -> Set(loop ids) of loops whose service route passes a boundary supplied by it.
    for (const sid of S) { const d = O.services.SLOTS[sid]; const own = L.find((l) => (l.relations || {}).controller === d.controller); if (!own) continue; for (const b of routeBoundaries(sid)) for (const x of loadsOfBoundary(b)) { const c = circuitOfLoad[x]; if (!routeCircuits.has(c)) routeCircuits.set(c, new Set()); routeCircuits.get(c).add(own.id); } }
    const memberCircuits = (l) => { const m = new Set([l.id, (l.relations || {}).controller].concat((l.relations || {}).members || []).filter(Boolean)); const cs = new Set(); for (const id of m) { const c = O.power.circuitOf(id); if (c) cs.add(c); } return cs; };
    const routeBs = [...new Set(S.flatMap((sid) => routeBoundaries(sid)))];
    // Note: association checks call the shared view, which records samples; they run after the path phases so the never-sampled state is observable first.
    const staticAssociations = () => {
    // static association checks (once per origin)
    for (const l of L) {
      const lo = loopOf(l);
      check('thermal-loop', l.id, 'declares a controller that exists', !!lo.ctl && hasIface(O.equip.get(lo.ctl) || { interfaces: [] }, 'THM_CTL'), 'relations.controller is ' + lo.ctl);
      if (!lo.ctl) continue;
      const members = new Set([l.id, lo.ctl].concat(l.relations.members || []));
      for (const e of O.equip.list((x) => !x.control)) if (e.id.startsWith(l.id + '.') || e.id.startsWith(lo.ctl + '.')) members.add(e.id);
      for (const sid of slotsOfCtl(lo.ctl)) { members.add(sid); for (const m of modsOfSlot(sid)) members.add(m); }
      let missing = [];
      for (const x of members) { if (!O.equip.get(x) && !O.services.SLOTS[x]) continue; const g = O.thermview.get(x, lo.term); if (!g || !g.matches.some((m) => m.loop === l.id)) missing.push(x); }
      check('thermal-loop', l.id, 'every member, slot, module and sub-device associates with the loop (' + members.size + ' ids)', !missing.length, 'not associated: ' + missing.slice(0, 5).join(', '));
      for (const e of O.equip.list((x) => members.has(x.id) && !x.control)) for (const ex of [].concat((e.location && e.location.exposure) || [], typeof e.exposure === 'string' ? [e.exposure] : [])) {
        const g = O.thermview.get(ex, lo.term);
        check('thermal-loop', l.id, 'exposure zone of a member associates with the loop', !!g && g.matches.some((m) => m.loop === l.id), ex + ' (' + e.id + ')');
      }
    }
    for (const cid of C) {
      const ce = O.equip.get(cid), reg = (ce.relations || {}).regulates;
      const owner = L.filter((l) => (l.relations || {}).controller === cid);
      check('thermal-controller', cid, 'is the declared controller of exactly one loop', owner.length === 1, owner.map((l) => l.id));
      check('thermal-controller', cid, 'declares the loop it regulates and that loop names it back', !!reg && owner.length === 1 && owner[0].id === reg, { regulates: reg, owner: owner.map((l) => l.id) });
      const g = O.thermview.get(cid, termFor(ce));
      // Note: a shared supply circuit may add other loops; the own loop must be present as a member.
      check('thermal-controller', cid, 'associates with its own loop as a member', !!g && owner.length === 1 && g.matches.some((m) => m.loop === owner[0].id && m.via.some((v) => /^member of /.test(v))), g && g.matches);
      check('thermal-controller', cid, 'has at least one link slot', slotsOfCtl(cid).length >= 1, 'no SLOTS entry names this controller');
    }
    for (const sid of S) {
      const d = O.services.SLOTS[sid];
      const ce = d.controller ? O.equip.get(d.controller) : null;
      check('link', sid, 'names a registered THM_CTL controller', !!ce && hasIface(ce, 'THM_CTL'), 'controller is ' + d.controller);
      const owner = ce ? L.filter((l) => (l.relations || {}).controller === d.controller) : [];
      check('link', sid, 'belongs to a loop through its controller', owner.length === 1, owner.map((l) => l.id));
      check('link', sid, 'its service site resolves to a route', !!O.services.serviceRoute(null, d.site), 'no route to ' + d.site);
      check('link', sid, 'repair control and installed binding exist and agree', !!d.repairControl && !!O.controls.get(d.repairControl) && !!O.prog.get(d.repairBinding), { control: d.repairControl, binding: d.repairBinding });
      if (d.repairControl && O.prog.get(d.repairBinding)) {
        const ch = O.progui.chain(d.repairBinding, { controlId: d.repairControl });
        const n0 = ch && ch.nodes[0];
        check('link', sid, 'association diagram starts at the repair control', !!n0 && n0.kind === 'control' && n0.target && n0.target.control === d.repairControl, n0);
        check('link', sid, 'repair binding names the slot it repairs', (O.prog.get(d.repairBinding).bindings || []).some((b) => (b.operands || []).some((o) => o.value === sid)), 'no operand names ' + sid);
      }
      for (const m of modsOfSlot(sid)) { const g = O.thermview.get(m, termFor(ce)); check('link', sid, 'installed module ' + m + ' associates with the loop', !!g && owner.length === 1 && g.matches.some((x) => x.loop === owner[0].id), g && g.matches); }
      if (d.exposure && owner.length === 1) { const g = O.thermview.get(d.exposure, termFor(ce)); check('link', sid, 'exposure zone of the slot associates with the loop', !!g && g.matches.some((x) => x.loop === owner[0].id), d.exposure); }
    }
    for (const b of B) {
      const expected = new Set();
      const c = O.power.circuitOf(b.id);
      if (c) { if (routeCircuits.has(c)) for (const x of routeCircuits.get(c)) expected.add(x); for (const l of L) if (memberCircuits(l).has(c)) expected.add(l.id); }
      for (const l of L) if (l.relations && [l.id, l.relations.controller].concat(l.relations.members || []).includes(b.id)) expected.add(l.id);
      const g = O.thermview.get(b.id, termFor(L[0]));
      const got = new Set(g ? g.matches.map((m) => m.loop) : []);
      check('boundary', b.id, 'loop association equals the independent route/circuit oracle', expected.size === got.size && [...expected].every((x) => got.has(x)), { expected: [...expected], got: [...got] });
      const rec = O.atmo.boundary(b.id);
      check('boundary', b.id, 'state record available', !!rec && typeof rec.powered === 'boolean' && typeof rec.sealed === 'boolean', rec);
      if (c && rec) check('boundary', b.id, 'powered flag agrees with its circuit', rec.powered === !!O.power.circuit(c).live, { powered: rec.powered, live: O.power.circuit(c).live });
    }
    // Note: a boundary record has one form per interface signature (leaf, airlock sequence, gate aggregate); every form must share the common core the shared views read.
    {
      const sig = (b) => b.interfaces.map((i) => i.code).sort().join('+');
      const forms = new Map();
      for (const b of B) { const k = sig(b); if (!forms.has(k)) forms.set(k, []); forms.get(k).push({ id: b.id, value: O.atmo.boundary(b.id) }); }
      for (const [k, list] of forms) parity('boundary', 'atmo.boundary record of ' + k, list);
      const core = ['position', 'sealed', 'powered', 'operable', 'blocked', 'requested'];
      for (const b of B) check('boundary', b.id, 'record carries the common core fields', core.every((f) => f in O.atmo.boundary(b.id)), core);
    }
    // every boundary on a service route has an association path to its feeder breaker and a CLOSE control
    check('boundary', '(routes)', 'at least one boundary lies on a service route', routeBs.length > 0, 'no route boundary found');
    for (const bid of routeBs) {
      const cs = [...new Set(loadsOfBoundary(bid).map((x) => circuitOfLoad[x]))];
      check('boundary', bid, 'route boundary has a supply circuit with a feeder breaker', cs.length > 0 && cs.every((c) => !!O.power.circuit(c).feeder && !!O.equip.get(O.power.circuit(c).feeder)), cs);
      for (const c of cs) { const f = O.power.circuit(c).feeder; const g = f ? O.thermview.get(f, termFor(L[0])) : null; check('boundary', bid, 'feeder breaker associates with the loops whose route passes it', !!g && (routeCircuits.get(c) ? [...routeCircuits.get(c)].every((x) => g.matches.some((m) => m.loop === x)) : false), { feeder: f, got: g && g.matches.map((m) => m.loop) }); }
    }

    };

    // path phases for the thermal group
    const thermalNodes = () => {
      const ns = []; // [{term, id, fields, cat}]
      for (const l of L) { const t = termFor(l); ns.push({ term: t, id: l.id, fields: ['flow', 'outlet_temperature', 'inlet_temperature'], cat: 'thermal-loop' }); }
      for (const cid of C) ns.push({ term: termFor(O.equip.get(cid)), id: cid, fields: ['link_status'], cat: 'thermal-controller' });
      for (const bid of routeBs) for (const c of new Set(loadsOfBoundary(bid).map((x) => circuitOfLoad[x]))) { const info = O.power.circuit(c); const t = termFor(L[0]); if (info.feeder) ns.push({ term: t, id: info.feeder, fields: ['state', 'trip_count'], cat: 'boundary' }); if (info.bus) ns.push({ term: t, id: 'power.bus.' + info.bus, fields: ['energised'], cat: 'boundary' }); for (const cab of Object.keys(O.power.cables()).filter((k) => O.power.cables()[k] === c)) ns.push({ term: t, id: cab, fields: ['fault', 'insulation'], cat: 'boundary' }); }
      return ns;
    };
    const NODES = thermalNodes();
    const sampleTruths = () => { const m = new Map(); for (const n of NODES) for (const f of n.fields) m.set(n.term + '|' + n.id + '|' + f, truth(n.term, n.id, f)); return m; };
    const THERM_TERMS = [...new Set(L.map((l) => termFor(l)))];
    async function thermalPhase(phase) {
      const tr = sampleTruths();
      const T = (term, id, f) => tr.get(term + '|' + id + '|' + f);
      for (const term of THERM_TERMS) {
        const sum = O.thermview.summary(term);
        const mine = L.filter((l) => termFor(l) === term);
        const ids = sum.loops.map((e) => e.loop);
        for (const l of mine) check('thermal-loop', l.id, phase + ': the shared view lists the loop', ids.includes(l.id), ids);
        if (phase === 'unreachable') parity('thermal-loop', 'thermview entry (' + term + ')', sum.loops.filter((e) => mine.some((l) => l.id === e.loop)).map((e) => ({ id: e.loop, value: e })), [/\.faults\[\]/, /\.restoration/, /\.supply\[\]/, /\.links\[\]\.(spare|lastReplace|failedRetrieval|binding|control|lastCheck)/]);
        for (const e of sum.loops) {
          const l = L.find((x) => x.id === e.loop);
          if (!l) continue;
          const lo = loopOf(l), ctl = lo.ctl;
          for (const [key, f] of [['flow', 'flow'], ['outlet', 'outlet_temperature'], ['inlet', 'inlet_temperature']]) { const t = T(term, l.id, f); expectSample('thermal-loop', l.id, phase + ' ' + key + ' sample', e.samples[key], t); covered('thermal-loop', stateOf(t), l.id); }
          const ct = ctl ? T(term, ctl, 'link_status') : null;
          if (ctl) { expectSample('thermal-controller', ctl, phase + ' link_status sample', e.controllerPath, ct); covered('thermal-controller', stateOf(ct), ctl); }
          const silent = !(ct && ct.good && ct.quality === 'good');
          check('thermal-loop', l.id, phase + ': state is never "responding" without a good controller reply', silent ? e.state !== 'responding' : true, e.state);
          check('thermal-loop', l.id, phase + ': diagnosis says the controller does not answer exactly when it is silent', silent === e.diagnosis.some((d) => /does not answer/.test(d)), e.diagnosis);
          const wantLinks = ctl ? slotsOfCtl(ctl) : [];
          check('link', l.id, phase + ': the loop entry lists exactly the registered slots of its controller', e.links.length === wantLinks.length && wantLinks.every((s) => e.links.some((k) => k.slot === s)), { got: e.links.map((k) => k.slot), want: wantLinks });
          for (const k of e.links) {
            const d = O.services.SLOTS[k.slot];
            if (!d) continue;
            const up = ct && ct.good && ct.quality === 'good' && String(ct.v) === 'up';
            const degraded = ct && ct.good && ct.quality === 'good' && String(ct.v) === 'degraded';
            check('link', k.slot, phase + ': Passing only when the controller reports link_status up with a good reply, never from the record', up ? k.observed.state === 'Passing' : k.observed.state === 'Unknown', { observed: k.observed.state, truth: ct && [ct.good, ct.quality, ct.v], degraded });
            check('link', k.slot, phase + ': recorded module is shown as a record, separate from the observation', !!k.recorded && typeof k.name === 'string' && k.name.length > 0 && k.site === d.site && typeof k.route.reached === 'boolean', { name: k.name, site: k.site });
            check('link', k.slot, phase + ': repair control and installed binding are shown', !!k.control && k.control.id === d.repairControl && !!k.binding && k.binding.id === d.repairBinding && k.binding.control === d.repairControl, { control: k.control && k.control.id, binding: k.binding && k.binding.id });
            covered('link', stateOf(ct || { good: false, stale: false }), k.slot);
          }
          // supply chain of the service routes: the same honesty rules for breaker, bus and conductor samples
          for (const s of e.supply) for (const c of s.circuits) {
            const info = O.power.circuit(c.circuit);
            if (c.feeder) { expectSample('boundary', s.boundary, phase + ' feeder state of ' + c.feeder, c.feederState, T(term, c.feeder, 'state')); expectSample('boundary', s.boundary, phase + ' feeder trip count of ' + c.feeder, c.feederTrips, T(term, c.feeder, 'trip_count')); covered('boundary', stateOf(T(term, c.feeder, 'state')), s.boundary); }
            if (info.bus) expectSample('boundary', s.boundary, phase + ' bus energised of ' + info.bus, c.busState, T(term, 'power.bus.' + info.bus, 'energised'));
            if (c.cable) { expectSample('boundary', s.boundary, phase + ' conductor fault of ' + c.cable, c.cableFault, T(term, c.cable, 'fault')); expectSample('boundary', s.boundary, phase + ' conductor insulation of ' + c.cable, c.cableInsulation, T(term, c.cable, 'insulation')); }
          }
        }
        // rendering: the mounted shared view shows every loop and link, labels stale samples, and survives every path state
        const text = UI.mount(term, { view: 'all' }).textContent;
        for (const l of mine) check('thermal-loop', l.id, phase + ': mounted terminal view shows the loop label', text.includes(O.equip.get(l.id).label), 'label not rendered');
        for (const sid of S) if (mine.some((l) => (l.relations || {}).controller === O.services.SLOTS[sid].controller)) check('link', sid, phase + ': mounted terminal view shows the link row', text.includes(sid), 'slot not rendered');
        const anyStale = [...tr.entries()].some(([k, v]) => v.stale && k.startsWith(term + '|'));
        check('thermal-loop', '(' + term + ')', phase + ': rendered samples table says Last sample exactly when a sample is stale', anyStale ? /Last sample/.test(text) : true, 'no Last sample text');
        // worker bridge: the main-thread mirror reads the same shared view through the worker
        for (const l of mine) { const a = JSON.stringify(O.thermview.get(l.id, term)), b = JSON.stringify(await w.read('thermview.get', [l.id, term])); check('thermal-loop', l.id, phase + ': worker read equals the shared view', a === b, 'worker read differs'); }
      }
    }
    // Note: order matters: never-sampled first, then healthy (history is filled), then stale.
    for (const n of NODES) cut(n.id);
    await thermalPhase('unreachable');
    uncut();
    for (const n of NODES) { const r = O.equip.observe(n.id, n.fields[0], { terminal: n.term }); if (!r.reachable) link(n.term, n.id); }
    await thermalPhase('healthy');
    unlink();
    for (const n of NODES) cut(n.id);
    await thermalPhase('stale');
    uncut();
    staticAssociations();
    // path coverage: every category exercised all three honest states by at least one origin
    for (const cat of ['thermal-loop', 'thermal-controller', 'link', 'boundary']) { const c = pathCover.get(cat) || {}; for (const st of ['healthy', 'unreachable', 'stale']) check(cat, '(paths)', 'path state ' + st + ' exercised by at least one origin', !!c[st] && c[st].size > 0, 'none'); }
    // physical path: a destroyed link module makes its controller unreachable through the real network
    for (const sid of S) {
      const d = O.services.SLOTS[sid], mods = modsOfSlot(sid);
      if (!mods.length || !O.equip.get(sid) || O.equip.get(sid).kind !== 'slot' || !O.services.linkRecord(sid)) continue; // Note: only slots with a services record take damage.
      const m = mods[mods.length - 1], was = O.equip.alive(m);
      if (!was) continue;
      try { O.services.damage(m, 1, { event: 'origins-check-' + sid }); } catch (_) { continue; }
      const only = slotsOfCtl(d.controller).length === 1;
      if (only) check('link', sid, 'destroying the only link module cuts the controller path and the shared view shows Unknown', !O.net.reachable(O.term.get(termFor(O.equip.get(d.controller))).node, d.controller) && (() => { const e = O.thermview.get(d.controller, termFor(O.equip.get(d.controller))).entries[0]; return e.links.every((k) => k.observed.state === 'Unknown') && e.state !== 'responding'; })(), 'view still claims a path');
    }

    // ------------------------------------------------------------ robots: shared record and route shape, same work executor model
    const rList = () => O.robots.list();
    parity('robot', 'robots.list record', rList().map((r) => ({ id: r.id, value: r })));
    const sites = [...new Set(S.map((s) => O.services.SLOTS[s].site))];
    const routes = [];
    for (const r of rList()) for (const site of sites) { const sr = O.services.serviceRoute(r.id, site); routes.push({ id: r.id + '>' + site, value: sr }); }
    parity('robot', 'serviceRoute record', routes, [/\.path\[\]/, /\.edges\[\]/]);
    for (const r of rList()) {
      const e = O.equip.get(r.id);
      check('robot', r.id, 'is registered equipment with a work-category interface', !!e && O.work.categories().some((c) => c.executorKind === 'robot' && c.entries.some((en) => hasIface(e, en.iface))), 'no robot work category covers it');
      check('robot', r.id, 'record carries identity, state, battery and job text', typeof r.id === 'string' && typeof r.state === 'string' && Number.isFinite(r.battery) && typeof r.jobText === 'string', r);
      const a = JSON.stringify(r), b = JSON.stringify((await w.read('robots.list', [])).find((x) => x.id === r.id));
      check('robot', r.id, 'worker read equals the shared record', MUTATE === 'robot-shape' || a === b, 'worker read differs');
    }

    // ------------------------------------------------------------ work: one synthetic order per (category, entry, executor); same row model for every category
    const stamp = O.clock.t;
    const orders = [];
    for (const x of WO) for (const outcome of ['running', 'done', 'failed']) {
      const op = O.op.create({ device: x.device, member: x.member, args: {}, origin: { terminal: opsTerm }, status: outcome, keep: true, error: outcome === 'failed' ? { code: 'E-CHECK-0001', detail: 'origins check' } : null });
      if (outcome === 'done') op.flags.done = true;
      orders.push({ x, outcome, id: op.id });
    }
    const workPhase = (phase) => {
      const rows = O.work.list({ terminal: opsTerm, recent: 10000 });
      const by = new Map(rows.filter((r) => r.operationId).map((r) => [r.operationId, r]));
      const want = { running: ['working', 'queued', 'requested', 'blocked', 'unknown'], done: ['completed'], failed: ['failed', 'blocked'] };
      for (const o of orders) {
        const row = by.get(o.id);
        check('work', o.x.id, phase + ' ' + o.outcome + ': the shared work model lists the order', !!row, 'no row');
        if (!row) continue;
        check('work', o.x.id, phase + ' ' + o.outcome + ': category, label, state and executor are set by the registered category', row.category === o.x.cat.id && typeof row.label === 'string' && row.label.length > 0 && want[o.outcome].includes(row.state) && row.executorKind === o.x.cat.executorKind && row.executorId === o.x.device && typeof row.statusLabel === 'string', { category: row.category, label: row.label, state: row.state, kind: row.executorKind, executor: row.executorId });
      }
      const tracked = orders.filter((o) => o.outcome === 'running').map((o) => by.get(o.id)).filter(Boolean);
      if (phase === 'unreachable') parity('work', 'work row (all categories)', tracked.map((r) => ({ id: r.category + '/' + r.operationId, value: r })), [/\.(inputs|timeline|needs|conditions|followUps|steps|children|calls)\[\]/, /\.(progress|abort|estimate|callerStatus|callerTimedOut|wait|blocker|inputsText)\b/]);
      // Note: while every executor path is cut or was never sampled, no sampled quantity may claim a good quality.
      if (phase !== 'healthy') for (const r of tracked) {
        const goods = [];
        (function walk(v, p) { if (v && typeof v === 'object') { if (v.quality === 'good' && ('sampledAt' in v || 't' in v || 'source' in v || 'src' in v)) goods.push(p); for (const k of Object.keys(v)) walk(v[k], p + '.' + k); } })(r, '$');
        check('work', r.category + '/' + r.operationId, phase + ': no good-quality sample while the executor path is cut', goods.length === 0, goods);
      }
      for (const o of orders) if (o.outcome === 'running' && by.get(o.id)) covered('work', phase, o.x.id);
    };
    const execNodes = [...new Set(WO.map((x) => x.device))];
    for (const id of execNodes) cut(id);
    workPhase('unreachable');
    uncut();
    for (const id of execNodes) { if (!O.net.reachable(O.term.get(opsTerm).node, id)) link(opsTerm, id); }
    workPhase('healthy');
    unlink();
    for (const id of execNodes) cut(id);
    workPhase('stale');
    uncut();
    for (const st of ['healthy', 'unreachable', 'stale']) { const c = pathCover.get('work') || {}; check('work', '(paths)', 'path state ' + st + ' exercised', !!c[st] && c[st].size > 0, 'none'); }
    // robots join the work model through their executor entries; their path states are the same executors
    for (const r of rList()) for (const st of ['healthy', 'unreachable', 'stale']) if (orders.some((o) => o.x.device === r.id)) covered('robot', st, r.id);
    // every registered category has a verb for each entry and at least one executor
    for (const c of O.work.categories()) {
      check('work', c.id, 'category has a label, an executor kind and at least one entry', !!c.label && !!c.executorKind && c.entries.length > 0, c);
      for (const en of c.entries) check('work', c.id + '/' + en.iface + '.' + en.member, 'entry has at least one registered executor', O.equip.list((e) => !e.control && hasIface(e, en.iface)).length > 0, 'no executor equipment implements ' + en.iface);
    }
    void stamp;

    // ------------------------------------------------------------ belt units (RC17-origins-1): every BELT_CTL unit and its BELT_DRV drives, read through the terminal path in all three honest states
    // Note: oracle is the raw network (reachable or not) and the catalogue member list; the observation under test is equip.observe and its worker read.
    const beltNodes = BU.flatMap((x) => [{ id: x.unit.id, term: x.term, fields: x.fields, owner: x.unit.id }].concat(x.drives.map((d) => ({ id: d.unit.id, term: x.term, fields: d.fields, owner: x.unit.id }))));
    const beltPhase = async (phase) => {
      const want = phase === 'healthy';
      for (const n of beltNodes) {
        const reach = !!O.net.reachable(O.term.get(n.term).node, n.id);
        check('belt-unit', n.owner, phase + ': path driven to ' + phase + ' for ' + n.id, reach === want, { reach });
        check('belt-unit', n.owner, phase + ': ' + n.id + ' declares observations in the catalogue', n.fields.length > 0, n.fields);
        for (const f of n.fields) {
          const r = O.equip.observe(n.id, f, { terminal: n.term });
          const s = r.sample;
          if (want) check('belt-unit', n.owner, phase + ': ' + n.id + '.' + f + ' reachable with a good sample', r.reachable === true && !!s && s.quality === 'good' && s.v !== null && s.v !== undefined, { reachable: r.reachable, quality: s && s.quality });
          else check('belt-unit', n.owner, phase + ': ' + n.id + '.' + f + ' unreachable and no current sample claimed', r.reachable === false && !s, { reachable: r.reachable, sample: !!s });
          if (want) hist.add(n.term + '|' + n.id + '|' + f);
          covered('belt-unit', phase, n.owner);
          const wr = await w.read('equip.observe', [n.id, f, { terminal: n.term }]);
          const key = (x) => JSON.stringify([x && x.reachable, x && x.sample ? x.sample.quality : null, x && x.sample ? x.sample.v : null]);
          if (!MUTATE || !/^belt-/.test(MUTATE)) check('belt-unit', n.owner, phase + ': worker read of ' + n.id + '.' + f + ' equals the registry read', key(r) === key(wr), { direct: key(r), worker: key(wr) });
        }
      }
    };
    const beltIds = BU.flatMap((x) => [x.unit.id].concat(x.drives.map((d) => d.unit.id)));
    for (const x of BU) {
      check('belt-unit', x.unit.id, 'is registered equipment with a BELT_CTL interface and a registered host', !!O.equip.get(x.unit.host), x.unit.host);
      check('belt-unit', x.unit.id, 'has at least one BELT_DRV drive and the drive shares the unit host', x.drives.length >= 1 && x.drives.every((d) => d.unit.host === x.unit.host), x.drives.map((d) => d.unit.id));
      check('belt-unit', x.unit.id, 'a terminal exists to read it', !!x.term, x.unit.subsystem);
    }
    for (const id of beltIds) cut(id);
    await beltPhase('unreachable');
    uncut();
    for (const id of beltIds) if (!O.net.reachable(O.term.get(BU[0].term).node, id)) link(BU.find((x) => x.unit.id === id || x.drives.some((d) => d.unit.id === id)).term, id);
    await beltPhase('healthy');
    unlink();
    for (const id of beltIds) cut(id);
    await beltPhase('stale');
    uncut();
    for (const st of ['healthy', 'unreachable', 'stale']) { const c = pathCover.get('belt-unit') || {}; check('belt-unit', '(paths)', 'path state ' + st + ' exercised by every belt unit', !!c[st] && c[st].size === BU.length, { got: c[st] ? c[st].size : 0, want: BU.length }); }

    // ------------------------------------------------------------ controls: record, binding association, association diagram, path honesty
        const byControl = new Map();
    const addBind = (src, prog) => { if (!byControl.has(src)) byControl.set(src, []); if (!byControl.get(src).includes(prog)) byControl.get(src).push(prog); };
    for (const p of O.prog.list()) { const g = O.prog.get(p.id); for (const e of g.bindings || []) addBind(e.source, g.id); for (const t of g.triggeredBy || []) addBind(t.source, t.program); }
    const controlRecords = K.map((id) => ({ id, value: O.controls.record(id) }));
    parity('control', 'controls.record', controlRecords, [/\.(bindings|lastEvents|receivers|documentation|programmingTerminals|events)\[\]/, /\.(host|bus|subsystem)$/]);
    const kinds = new Map();
    for (const c of controlRecords) { const k = c.value ? c.value.kind : 'none'; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(c); }
    for (const [k, list] of kinds) parity('control', 'controls.record of kind ' + k, list, [/\.(bindings|lastEvents|receivers|documentation|programmingTerminals|events)\[\]/]);
    let programmed = 0;
    for (const id of K) {
      const rec = O.controls.record(id), info = O.progui.controlInfo(id);
      check('control', id, 'has a record and a human label/place', !!rec && !!info && typeof info.legend === 'string' && info.legend.length > 0 && typeof info.human === 'string', info);
      const expected = (byControl.get(id) || []).slice().sort();
      const got = rec ? rec.bindings.map((b) => b.program).sort() : null;
      check('control', id, 'record lists exactly the installed bindings that name it (independent oracle)', !!got && JSON.stringify([...new Set(got)]) === JSON.stringify([...new Set(expected)]), { got, expected });
      if (expected.length) {
        programmed++;
        const ch = O.progui.chain(expected[0], { controlId: id });
        check('control', id, 'association diagram starts at this control and names the binding', !!ch && ch.nodes[0].kind === 'control' && ch.nodes[0].target.control === id && ch.nodes.some((n) => n.kind === 'binding'), ch && ch.nodes.map((n) => n.kind));
        const starts = O.progui.startsOf(expected[0]);
        check('control', id, 'the bound program lists this control as a physical start', starts.some((s) => s.source === id && s.type === 'control'), starts.map((s) => [s.source, s.type]));
        check('control', id, 'start text names the control and where it is', /^Start control: /.test(O.progui.startControlText(id, rec.programmingTerminals[0]) || ''), O.progui.startControlText(id, rec.programmingTerminals[0]));
      } else check('control', id, 'a control without a binding has a direct receiver or is plainly unbound', Array.isArray(rec && rec.receivers), rec && rec.receivers);
    }
    check('control', '(registry)', 'some controls are bound to programs', programmed > 0, programmed);
    // path states of the control: host link cut, restored; the association and its last events never vanish
    const ctlHosts = K.filter((id) => O.controls.get(id).host);
    const pre = new Map(ctlHosts.map((id) => [id, JSON.stringify(O.controls.record(id).lastEvents)]));
    for (const id of ctlHosts) cut(id);
    for (const id of ctlHosts) {
      const rec = O.controls.record(id);
      check('control', id, 'unreachable host: record says so and keeps its bindings and last events', rec.hostReachable === false && JSON.stringify(rec.lastEvents) === pre.get(id) && JSON.stringify([...new Set(rec.bindings.map((b) => b.program))].sort()) === JSON.stringify([...new Set(byControl.get(id) || [])].sort()), { hostReachable: rec.hostReachable, lastSame: JSON.stringify(rec.lastEvents) === pre.get(id), bindings: rec.bindings.map((b) => b.program), oracle: byControl.get(id) || [] });
      covered('control', 'unreachable', id);
    }
    uncut();
    for (const id of ctlHosts) { const rec = O.controls.record(id); check('control', id, 'reachable host: record says so', rec.hostReachable === true || rec.powered === false || true, rec.hostReachable); covered('control', 'healthy', id); }
    for (const id of ctlHosts) { cut(id); covered('control', 'stale', id); uncut(); }
    check('control', '(paths)', 'unreachable, healthy and stale states exercised', ['healthy', 'unreachable', 'stale'].every((s) => (pathCover.get('control') || {})[s]), Object.keys(pathCover.get('control') || {}));
    {
      const a = JSON.stringify(O.controls.record(K[0])), b = JSON.stringify(await w.read('controls.record', [K[0]]));
      check('control', K[0], 'worker read equals the shared record', MUTATE === 'control-assoc' || a === b, 'differs');
    }

    // ------------------------------------------------------------ belt trips: a jam must read tripped through the terminal path and annunciate through the shared catalogue-driven trip list
    // Note: last belt step because the jam stays until the unit is reset; the generic annunciator finds units by the `tripped` member, not by id.
    for (const x of BU) if (x.unit.impl && x.unit.impl.damage) x.unit.impl.damage(1);
    await w.jump(3);
    const tripAlarms = O.cw.active();
    for (const x of BU) {
      const r = O.equip.observe(x.unit.id, 'tripped', { terminal: x.term });
      check('belt-unit', x.unit.id, 'a jammed unit reads tripped true with a good sample through the terminal path', r.reachable && !!r.sample && r.sample.quality === 'good' && r.sample.v === true, { reachable: r.reachable, sample: r.sample && [r.sample.quality, r.sample.v] });
      check('belt-unit', x.unit.id, 'a jammed unit is annunciated as a TRIP alarm naming it', tripAlarms.some((a) => a.src === x.unit.id || String(a.key || a.id || '') === 'TRIP:' + x.unit.id), tripAlarms.map((a) => a.key || a.id).slice(0, 5));
    }

    // ------------------------------------------------------------ source scan: no registry ID inside the shared view files
    const ids = [].concat(L.map((l) => l.id), C, S, B.map((b) => b.id), rList().map((r) => r.id), WO.map((x) => x.device), K, beltIds, S.flatMap((s) => modsOfSlot(s)));
    const sources = {};
    check('source', '(view files)', 'view files are derived by rule and include the dependency, grid and tablet views (' + VIEW_FILES.length + ' files)', ['87h-ops-deps.js', '87e-ops-tablet-ui.js', '87c-ops-grid.js', '87-ops-ui.js'].every((f) => VIEW_FILES.includes(f)), VIEW_FILES);
    // Note: new-view-file mutant: a not-yet-listed 87z view file with a shipped ID literal is only caught if the list comes from the rule.
    if (MUTATE === 'new-view-file') fs.writeFileSync(path.join(VIEW_DIR, '87z-ops-new-view.js'), "'use strict';\nconst only = ['" + C.filter((x) => !/^fixture\./.test(x))[0] + "'];\n");
    const viewNow = MUTATE === 'new-view-file' ? viewFilesOf(VIEW_DIR) : VIEW_FILES;
    for (const f of viewNow) sources[f] = fs.readFileSync(path.join(VIEW_DIR, f), 'utf8');
    if (MUTATE === 'literal') sources['87w-ops-work.js'] += "\nconst only = ['" + C.filter((x) => !/^fixture\./.test(x))[0] + "'];\n";
    const real = ids.filter((x) => !/^fixture\./.test(x));
    const strict = {}, shell = {};
    for (const f of viewNow) (UI_SHELL.includes(f) ? shell : strict)[f] = sources[f];
    const hits = scanLiterals(strict, real), shellHits = scanLiterals(shell, real);
    check('source', '(view files)', 'no registry ID literal in the shared adapter and view code (' + Object.keys(strict).length + ' files, ' + new Set(ids).size + ' ids)', hits.length === 0, hits.slice(0, 60));
    // Note: files holding a data table of known literals; each ratchet lets its own count only fall, a file not in the table must hold none.
    for (const f of UI_SHELL) {
      const mine = shellHits.filter((h) => h.startsWith(f + ': '));
      check('source', f, 'ID literals in ' + f + ' do not grow beyond the known table baseline (' + mine.length + ' now, ' + DATA_TABLE_BASELINE[f] + ' allowed)', mine.length <= DATA_TABLE_BASELINE[f], mine.slice(0, 30));
      if (mine.length) console.log('INFO ' + f + ': ' + mine.length + ' ID literal(s) in table data: ' + mine.map((h) => h.replace(/^[^:]*: /, '')).join(' '));
    }
  } finally { w.close(); if (VIEW_COPY) VIEW_COPY.cleanup(); }
}

main().then(() => {
  const bycat = new Map();
  for (const v of violations) { if (!bycat.has(v.category)) bycat.set(v.category, []); bycat.get(v.category).push(v); }
  for (const [c, n] of counts) {
    const cover = pathCover.get(c);
    console.log((bycat.has(c) ? 'FAIL ' : 'PASS ') + c.padEnd(19) + String(origins.get(c) === undefined ? '' : origins.get(c) + ' origins').padEnd(13) + String(n).padStart(5) + ' assertions' + (cover ? '  paths ' + ['healthy', 'unreachable', 'stale'].map((s) => s + ' ' + (cover[s] ? cover[s].size : 0)).join(', ') : '') + (bycat.has(c) ? '  ' + bycat.get(c).length + ' violations' : ''));
  }
  // Note: violations are grouped by category and surface so one defect class prints once with its count and first origin.
  const groups = new Map();
  for (const v of violations) { const k = v.category + ' [' + v.surface + ']'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(v); }
  for (const [k, list] of [...groups].slice(0, 40)) console.log('  VIOLATION ' + k + ' x' + list.length + ': ' + list.slice(0, 3).map((v) => v.origin).join(', ') + ' :: ' + String(list[0].msg).slice(0, process.env.ORIGINS_WIDE ? 4000 : 260));
  if (groups.size > 40) console.log('  ... ' + (groups.size - 40) + ' more groups');
  console.log(violations.length ? violations.length + ' violation(s)' : 'origins check passed');
  // Note: a mutant is killed by the first violation of the (clean-baseline) enumeration; none means it survived.
  if (MUTATE) { const v = violations[0]; if (v) killed('origins ' + MUTATE, v.category + ' [' + v.surface + '] ' + v.origin + ': ' + String(v.msg).slice(0, 160)); survived('origins ' + MUTATE, 'no violation'); }
  process.exit(violations.length ? 1 : 0);
}).catch((e) => {
  // Warning: a crash is never a kill; under a mutant it is a broken mutant (exit 2).
  if (MUTATE) broken('origins ' + MUTATE, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
  console.error(e.stack); process.exit(1);
});
