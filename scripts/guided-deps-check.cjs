// Note: targeted check for the OPS.deps dependency registry of the Readings hierarchy (G20.3, TM-1, Q84). No browser: real sim, seed 731.
// Note: DEPS_MUTANT=shortest|idsort|nodir|noscc|nowater|dangling|waterlink must make this check fail; DEPS_JS_DIR points the sim at another JS tree (RED runs).
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { killed, survived, broken, unknown } = require('./lib/mutate.cjs');
const MUTANT = process.env.DEPS_MUTANT || '';
const MODULE_MUTANTS = ['shortest', 'idsort', 'nodir', 'noscc', 'nowater'];
const MUTANTS = [...MODULE_MUTANTS, 'dangling', 'waterlink', 'crawleronly'];
if (MUTANT && !MUTANTS.includes(MUTANT)) unknown(MUTANT, MUTANTS);
const ALL_SUBS = ['water', 'lifesupport', 'garden', 'transport', 'docking', 'robotics', 'power', 'thermal', 'comms', 'flight', 'computers', 'science'];
// Note: the six subsystems of Q84 must contribute declared (or table-referenced) dependencies of their own.
const DECLARED_SUBS = ['water', 'lifesupport', 'garden', 'transport', 'docking', 'robotics'];

// Note: seeded PRNG so failures reproduce.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function graphs() {
  const r = rng(731), out = [];
  for (let g = 0; g < 40; g++) {
    const n = 4 + Math.floor(r() * 18), ids = Array.from({ length: n }, (_, i) => 'n.' + i), es = [];
    // Note: random DAG on a hidden topological order, plus random back edges for cycles in odd graphs.
    const perm = ids.slice().sort(() => r() - 0.5);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (r() < 0.25) es.push({ from: perm[i], to: perm[j] });
    if (g % 2) for (let k = 0; k < 3; k++) { const i = Math.floor(r() * n), j = Math.floor(r() * n); if (i !== j) es.push({ from: perm[Math.max(i, j)], to: perm[Math.min(i, j)] }); }
    out.push({ name: 'random-' + g, nodes: ids, edges: es });
  }
  // Note: diamond with unequal path lengths: a->b->c->d and a->d; longest path puts d on level 3.
  out.push({ name: 'diamond', nodes: ['a', 'b', 'c', 'd'], edges: [{ from: 'a', to: 'd' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }], expect: { a: 0, b: 1, c: 2, d: 3 } });
  // Note: a cycle x<->y with a dependent above and a dependency below.
  out.push({ name: 'cycle', nodes: ['top', 'x', 'y', 'bottom'], edges: [{ from: 'top', to: 'x' }, { from: 'x', to: 'y' }, { from: 'y', to: 'x' }, { from: 'y', to: 'bottom' }], expect: { top: 0, x: 1, y: 1, bottom: 2 }, scc: [['x', 'y']] });
  // Note: three-node ring entered from the side, with the ring feeding a chain.
  out.push({ name: 'ring', nodes: ['p', 'q', 'r', 's', 't'], edges: [{ from: 'p', to: 'q' }, { from: 'q', to: 'r' }, { from: 'r', to: 's' }, { from: 's', to: 'q' }, { from: 'r', to: 't' }, { from: 'p', to: 't' }], expect: { p: 0, q: 1, r: 1, s: 1, t: 2 }, scc: [['q', 'r', 's']] });
  return out;
}
function checkLayout(g, rows) {
  const by = new Map(rows.map((x) => [x.id, x]));
  assert.equal(rows.length, new Set(g.nodes).size, g.name + ': every node once');
  for (const id of g.nodes) assert.ok(by.has(id), g.name + ': missing ' + id);
  const sameScc = (a, b) => a === b || (by.get(a).scc && by.get(a).scc === by.get(b).scc);
  for (const e of g.edges) {
    if (e.from === e.to || sameScc(e.from, e.to)) continue;
    assert.ok(by.get(e.from).level < by.get(e.to).level, `${g.name}: level(${e.from})=${by.get(e.from).level} must be < level(${e.to})=${by.get(e.to).level}`);
  }
  // Note: tightness of the longest path: a node below level 0 has a dependent exactly one level above it (in another SCC).
  for (const x of rows) if (x.level > 0) assert.ok(g.edges.some((e) => e.to === x.id && !sameScc(e.from, e.to) && by.get(e.from).level === x.level - 1) || rows.some((y) => y.scc && y.scc === x.scc && g.edges.some((e) => e.to === y.id && !sameScc(e.from, e.to) && by.get(e.from).level === x.level - 1)), `${g.name}: ${x.id} level ${x.level} not tight`);
  for (const x of rows) if (x.level === 0) assert.ok(!g.edges.some((e) => e.to === x.id && !sameScc(e.from, e.to)), `${g.name}: ${x.id} on level 0 has a dependent`);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].level <= rows[i].level, g.name + ': rows in level order');
  if (g.expect) for (const [id, l] of Object.entries(g.expect)) assert.equal(by.get(id).level, l, `${g.name}: level(${id})`);
  for (const set of g.scc || []) { const s = by.get(set[0]).scc; assert.ok(s, g.name + ': ' + set[0] + ' must be in a condensed cycle'); for (const id of set) assert.equal(by.get(id).scc, s, g.name + ': same SCC ' + id); }
}

(async () => {
  const t0 = Date.now();
  const w = createSimulation({ seed: 731, directory: process.env.DEPS_JS_DIR || undefined });
  try {
    await w.init();
    const ev = (src) => JSON.parse(vm.runInContext('JSON.stringify((() => { ' + src + ' })())', w.sandbox));
    assert.equal(ev('return typeof H.ops.deps.layout === "function" && typeof H.ops.deps.edges === "function";'), true, 'OPS.deps API present');
    if (MODULE_MUTANTS.includes(MUTANT)) ev(`H.ops.deps._mutant = ${JSON.stringify(MUTANT)}; return 0;`);
    // Note: crawleronly = the pre-G21.5 rule: robot->airlock edges by a crawler label pattern instead of the route graph.
    if (MUTANT === 'crawleronly') ev(`H.ops.deps.register('route', () => []); const d = H.ops.deps.DECL.robotics; d.push({ from: { kind: 'robot', iface: 'ROB_SVC', label: /crawler/i }, to: { group: 'bnd.airlocks', hostOf: { sub: 'docking', iface: 'DCK_DRV' }, label: /hull/i }, via: 'exterior access airlock' }); H.ops.deps.declare('robotics', d); return 0;`);
    if (MUTANT === 'dangling') ev(`const d = H.ops.deps.DECL.water; d.push({ from: { group: 'water.pumps' }, to: { tpl: 'water.no_such_tank' }, via: 'mutant' }); H.ops.deps.declare('water', d); return 0;`);

    // Note: waterlink = a water controller edge into the link/receiver chain (the opening fixture's chain leaking into water guidance).
    if (MUTANT === 'waterlink') ev(`const d = H.ops.deps.DECL.water; d.push({ from: { id: /^water\\.controller$/ }, to: { id: /^comms\\.receiver_b$/ }, via: 'mutant' }); H.ops.deps.declare('water', d); return 0;`);

    // ---- (a) pure layout properties
    const G = graphs();
    for (const g of G) checkLayout(g, ev(`return H.ops.deps.layout(${JSON.stringify(g.nodes)}, ${JSON.stringify(g.edges)});`));
    // Note: sort inside a level: subsystem order first, then numeric-aware id, then input order (stable).
    const sortRows = ev(`return H.ops.deps.layout([{ id: 'x.10', subsystem: 'b' }, { id: 'x.2', subsystem: 'b' }, { id: 'z.1', subsystem: 'a' }, { id: 'y.02', subsystem: 'b' }, { id: 'y.2', subsystem: 'b' }, { id: 'w.1', subsystem: 'q' }], [], ['a', 'b']).map((r) => r.id);`);
    assert.deepEqual(sortRows, ['z.1', 'x.2', 'x.10', 'y.02', 'y.2', 'w.1'], 'within-level sort: subsystem order, natural id, stable');
    const stable2 = ev(`return H.ops.deps.layout([{ id: 'y.2', subsystem: 'b' }, { id: 'y.02', subsystem: 'b' }], [], ['b']).map((r) => r.id);`);
    assert.deepEqual(stable2, ['y.2', 'y.02'], 'natural ties keep input order');

    // ---- (b) real edges at the 12 programming terminals
    const probs = ev('return H.ops.deps.problems();');
    assert.deepEqual(probs, [], 'no dangling or empty declarations: ' + JSON.stringify(probs).slice(0, 400));
    const E = ev('return H.ops.deps.edges();');
    const dangling = ev(`return H.ops.deps.edges().filter((e) => !(H.ops.equip.get(e.from) || H.ops.deps.pseudo(e.from)) || !(H.ops.equip.get(e.to) || H.ops.deps.pseudo(e.to))).map((e) => e.from + '>' + e.to);`);
    assert.deepEqual(dangling, [], 'every edge endpoint is a device or a registered pseudo-node');
    assert.equal(ev('const a = H.ops.deps.edges(), b = H.ops.deps.edges(); return a === b;'), true, 'edges are memoised (same list between calls)');
    // Note: RC17-origins-3: the network root and the airlock host come from registry data, so the edges they produce must exist.
    assert.equal(ev("return H.ops.equip.group('net.root').length;"), 1, 'exactly one equipment is in the registry group net.root');
    assert.ok(E.filter((e) => e.kind === 'net').length >= 10, 'the net adapter reaches the hubs from the root: ' + E.filter((e) => e.kind === 'net').length);
    assert.ok(E.some((e) => e.via === 'runs the lock cycle'), 'the docking sequencer drives at least one airlock (host derived from the sequencer)');
    // Note: G21.5: robot->boundary edges come from the route graph for every robot and every boundary, hatch and lane gate it passes.
    const RB = ev('return H.ops.services.routeBoundaries();');
    assert.ok(RB.some((b) => b.id === 'bnd.hull_door_4' && b.robots.includes('robots.service_unit_a')) && RB.some((b) => b.kind === 'hatch' && b.robots.includes('robots.hull_crawler_c')), 'route graph: service_unit_a passes bnd.hull_door_4, the crawler passes the hull airlock hatch');
    const missRB = [];
    for (const b of RB) for (const r of b.robots) if (!E.some((e) => e.from === r && e.to === b.id)) missRB.push(r + '>' + b.id);
    assert.deepEqual(missRB, [], 'every robot depends on every route boundary it passes: ' + missRB.slice(0, 4).join('; '));
    assert.ok(!E.some((e) => e.via === 'exterior access airlock'), 'no label-pattern robot->airlock rule remains');
    const NO = ev('return H.ops.deps.NO_DEPS;');
    for (const [s, why] of Object.entries(NO)) assert.ok(typeof why === 'string' && why.length > 10, 'NO_DEPS ' + s + ' has a reason');
    const terms = ev(`return H.ops.term.list('prog').map((t) => ({ id: t.id, subsystem: t.subsystem, caps: t.caps, scope: H.ops.equip.list((e) => !e.control && (t.caps.includes(e.subsystem) || t.subsystem === e.subsystem)).map((e) => ({ id: e.id, sub: e.subsystem })) }));`);
    assert.equal(terms.length, 12, '12 programming terminals');
    const missing = [];
    const perTerm = [];
    for (const t of terms) {
      const subs = [...new Set(t.scope.map((d) => d.sub))].filter((s) => ALL_SUBS.includes(s));
      for (const s of subs) {
        const ids = new Set(t.scope.filter((d) => d.sub === s).map((d) => d.id));
        const any = E.filter((e) => ids.has(e.from));
        const decl = E.filter((e) => e.kind === 'declared' && e.subsystem === s && (ids.has(e.from) || ids.has(e.to)));
        const need = DECLARED_SUBS.includes(s) ? decl.length : any.length;
        if (!need && !NO[s]) missing.push(`${t.id}: ${s} has no ${DECLARED_SUBS.includes(s) ? 'declared' : ''} dependency`);
      }
      // Note: the real Readings input must also satisfy the layering rule.
      const lay = ev(`const ids = ${JSON.stringify(t.scope.map((d) => d.id))}; const c = H.ops.deps.closure(ids, 4); const rows = H.ops.deps.layout(c.nodes, c.edges, ${JSON.stringify(t.caps)}); return { nodes: c.nodes, edges: c.edges.map((e) => ({ from: e.from, to: e.to })), rows, extra: c.extra.length };`);
      checkLayout({ name: t.id, nodes: lay.nodes, edges: lay.edges }, lay.rows);
      perTerm.push(`${t.id}: scope ${t.scope.length}, closure +${lay.extra}, edges ${lay.edges.length}, levels ${1 + Math.max(0, ...lay.rows.map((r) => r.level))}`);
    }
    assert.deepEqual(missing, [], 'every listed subsystem has dependencies or a NO_DEPS reason');

    // ---- (b2) AC7/A44: water and record-copy guidance derives from their own graph; the opening link-to-reception chain stays out of it
    // Note: link chain = link slots/modules, thermal controllers' receivers, link recovery or reception nodes.
    const LINK_NODE = /^(comms\.service_connection_|mod\.link_|comms\.receiver_)|link_recovery|reception/;
    const scopeIds = ev(`return H.ops.equip.list((e) => e.subsystem === 'water' || e.interfaces.some((i) => i.code === 'REC_STORE')).map((e) => e.id);`);
    assert.ok(scopeIds.includes('water.controller') && scopeIds.length > 10, 'AC7 scope holds the water controller and the record stores: ' + scopeIds.length);
    const leaks = [];
    for (const id of scopeIds) {
      const c = ev(`const c = H.ops.deps.closure([${JSON.stringify(id)}], 4); return { nodes: c.nodes, edges: c.edges.map((e) => [e.from, e.to]) };`);
      for (const n of c.nodes) if (LINK_NODE.test(n)) leaks.push(id + ' reaches ' + n);
      for (const [f, t] of c.edges) if (LINK_NODE.test(f) || LINK_NODE.test(t)) leaks.push(id + ' edge ' + f + '>' + t);
    }
    assert.deepEqual(leaks, [], 'water/record-store dependency closure contains no link-to-reception node: ' + leaks.slice(0, 4).join('; '));
    // Note: positive control: the same detector sees the chain from the thermal controller, so the empty result above is not vacuous.
    const thermalHits = ev(`const c = H.ops.deps.closure(['thermal.controller_b'], 4); return c.nodes.filter((n) => /^comms\\.service_connection_/.test(n));`);
    assert.ok(thermalHits.length >= 1 && thermalHits.every((n) => LINK_NODE.test(n)), 'detector sees the link slots from thermal.controller_b: ' + JSON.stringify(thermalHits));

    // ---- (c) counts
    const byKind = {}, bySub = {};
    for (const e of E) { byKind[e.kind] = (byKind[e.kind] || 0) + 1; if (e.kind === 'declared') bySub[e.subsystem] = (bySub[e.subsystem] || 0) + 1; }
    console.log('edges', E.length, 'by kind', JSON.stringify(byKind));
    console.log('declared by subsystem', JSON.stringify(bySub));
    for (const l of perTerm) console.log('  ' + l);
    console.log(`deps check: PASS (${G.length} layout graphs, ${terms.length} terminals, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    w.close();
    // Note: a mutant run that passes every property survived.
    if (MUTANT) survived('deps ' + MUTANT, 'every property still holds');
    process.exit(0);
  } catch (e) {
    try { w.close(); } catch (e2) { /* Note: the sim may already be closed. */ }
    // Warning: only a failed assertion kills a mutant; any other error is a broken mutant (exit 2).
    if (MUTANT) {
      if (e && e.code === 'ERR_ASSERTION') killed('deps ' + MUTANT, String(e.message).split('\n')[0].slice(0, 160));
      broken('deps ' + MUTANT, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
    }
    console.error('deps check: FAIL\n' + (e && e.message || e));
    process.exit(1);
  }
})();
