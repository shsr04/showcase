const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sourceGraph } = require('./lib/source-graph.cjs');
const { bundleParts, referenceParts, MODULES } = require('./lib/change-selection.cjs');
const entry = path.resolve(__dirname, '../public/endurance/index.html');
const graph = sourceGraph(entry), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'guided-selection-'));
try {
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
  assert.equal(Object.keys(require.cache).some(file => /(?:playwright|scripts\/lib\/browser\.cjs)/.test(file)), false);
  console.log('change selection checks passed: external module identity, owning checks, tracked reference bytes, inline checkpoint compatibility, no browser imports');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
