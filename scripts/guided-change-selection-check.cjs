const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sourceGraph } = require('./lib/source-graph.cjs');
const { bundleParts, referenceParts, unowned, MODULES, ALL } = require('./lib/change-selection.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const entry = path.resolve(__dirname, '../public/endurance/index.html');
const graph = sourceGraph(entry);
const MUTANT = (process.argv.find(a => a.startsWith('--mutate=')) || '').slice(9);
const MUTANTS = ['drop', 'empty', 'badgroup'];
// Note: a mutant run is killed only by the coverage assertion on its mutated table, never by an unrelated failure.
const mutate = (table) => {
  if (MUTANT === 'drop') delete table['87c-ops-grid.js'];
  if (MUTANT === 'empty') table['87h-ops-deps.js'] = [];
  if (MUTANT === 'badgroup') table['89a-ops-belts.js'] = ['rout'];
};
const productNames = graph.map(asset => asset.name === 'index.html' ? 'page' : path.basename(asset.name));
if (MUTANT) {
  runMutant(MUTANT, MUTANTS, async () => {
    const table = { ...MODULES }; mutate(table);
    assert.deepEqual(unowned(productNames, table), [], 'product parts without an owning probe group');
    return { failed: 0 };
  });
} else withMutantDir({ prefix: 'guided-selection' }, async (temp) => {
  for (const asset of graph) { const file = path.join(temp, asset.name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, asset.source); }
  const candidate = path.join(temp, 'index.html'), before = bundleParts(candidate);
  fs.appendFileSync(path.join(temp, 'js/83-ops-plant.js'), '\n// targeted candidate edit');
  const after = bundleParts(candidate);
  const changed = Object.keys(after).filter(name => before[name] !== after[name]);
  assert.deepEqual(changed, ['83-ops-plant.js']);
  assert.deepEqual(MODULES[changed[0]], ['route', 'h0', 'watch', 'blind']);
  const head = referenceParts(candidate, graph.find(asset => asset.name === 'index.html').source, name => graph.find(asset => asset.name === name)?.source ?? null);
  assert.equal(head['83-ops-plant.js'], before['83-ops-plant.js']);
  assert.notEqual(head['83-ops-plant.js'], after['83-ops-plant.js']);
  const inline = '<html><script type="text/plain" id="sim-worker">worker();</script><script>/* ==== 83-ops-plant.js ==== */\nplant();</script></html>';
  const old = referenceParts(candidate, inline, () => { throw new Error('inline reference must not fetch assets'); });
  assert.ok(old['83-ops-plant.js']); assert.ok(old['sim-worker']); assert.ok(old.page);
  // Note: every product file of the source graph and of the js directory names an owning probe group; no stale key remains.
  const onDisk = fs.readdirSync(path.join(path.dirname(entry), 'js')).filter(f => f.endsWith('.js'));
  assert.deepEqual(onDisk.filter(f => !productNames.includes(f)), [], 'js files on disk that the entry page does not reach');
  const table = { ...MODULES };
  assert.deepEqual(unowned(productNames, table), [], 'product parts without an owning probe group');
  const legacy = new Set(['sim-worker']);
  assert.deepEqual(Object.keys(table).filter(k => !productNames.includes(k) && !legacy.has(k)), [], 'table keys that name no product part');
  // Note: a weak coverage check would miss these; each mutated table must be reported.
  for (const [label, mut] of [['dropped module', t => { delete t['87c-ops-grid.js']; }], ['empty groups', t => { t['87h-ops-deps.js'] = []; }], ['unknown group', t => { t['89a-ops-belts.js'] = ['rout']; }], ['non-array', t => { t['62-belt-drive.js'] = 'route'; }]]) {
    const t = { ...MODULES }; mut(t);
    assert.equal(unowned(productNames, t).length, 1, 'mutant not detected: ' + label);
  }
  assert.ok(ALL.length === 6);
  // Note: index.html is the only list of page scripts; a second, unread copy in the bootstrap drifted (O-2).
  assert.deepEqual(graph.filter(asset => /__HALCYON_SCRIPT_FILES/.test(asset.source)).map(asset => asset.name), [], 'a second script list exists');
  assert.equal(Object.keys(require.cache).some(file => /(?:playwright|scripts\/lib\/browser\.cjs)/.test(file)), false);
  console.log('change selection checks passed: external module identity, owning checks for every product file, tracked reference bytes, inline checkpoint compatibility, no browser imports');
}).catch(e => { console.error(e.stack || e); process.exit(1); });
