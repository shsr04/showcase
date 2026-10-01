const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const { sourceGraph, assetSha } = require('./lib/source-graph.cjs');
async function check() {
  const a = createSimulation({ seed: 731 }), b = createSimulation({ seed: 20260704 });
  try {
    await Promise.all([a.init(), b.init()]);
    const before = await b.serialize();
    await a.jump(2);
    assert.deepEqual(await b.serialize(), before, 'worlds must be isolated');
    await assert.rejects(a.command('missing.nope'), /unknown simulation command/);
    await a.command('save.now', ['node-adapter-check']);
    const storage = a.storage();
    assert.equal(typeof storage['endurance.run.v1'], 'string');
    const restored = createSimulation({ seed: 731, storage, search: '' });
    try { await restored.init(); assert.deepEqual((await restored.serialize()).clock, (await a.serialize()).clock); }
    finally { restored.close(); }
    storage['endurance.run.v1'] = 'mutated';
    assert.notEqual(a.storage()['endurance.run.v1'], 'mutated');
  } finally { a.close(); b.close(); }
  await assert.rejects(a.init(), /closed/);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'guided-node-check-'));
  try {
    fs.writeFileSync(path.join(temp, 'sim-worker.js'), "self.addEventListener('message',()=>self.postMessage({type:'boot-error',error:'intentional failure'}));");
    const broken = createSimulation({ directory: temp });
    try { await assert.rejects(broken.init(), /intentional failure/); } finally { broken.close(); }
    const confined = path.join(temp, 'js');
    fs.mkdirSync(confined);
    fs.writeFileSync(path.join(confined, 'sim-worker.js'), "importScripts('../outside.js');");
    fs.writeFileSync(path.join(temp, 'outside.js'), '');
    assert.throws(() => createSimulation({ directory: confined }), /escapes/);
    fs.writeFileSync(path.join(temp, 'sim-worker.js'), "self.addEventListener('message',()=>{});");
    const silent = createSimulation({ directory: temp, requestTimeoutMs: 10 });
    try { await assert.rejects(silent.init(), /timed out/); } finally { silent.close(); }
    fs.writeFileSync(path.join(temp, 'index.html'), '<script src="sim-worker.js"></script>');
    const beforeHash = assetSha(path.join(temp, 'index.html'));
    fs.appendFileSync(path.join(temp, 'sim-worker.js'), '\n// changed dependency');
    assert.notEqual(assetSha(path.join(temp, 'index.html')), beforeHash);
    const graph = sourceGraph(path.resolve(__dirname, '../public/endurance/index.html'));
    for (const name of ['js/sim-worker.js', 'js/sim-worker-runtime.js', 'js/worker-preamble.js', 'js/worker-manifest.js']) assert.ok(graph.some(file => file.name === name), name);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  console.log('simulation adapter checks passed: isolation, protocol errors, persistence, boot failure, import confinement, request timeout, asset identity');
}
check().catch(error => { console.error(error.stack); process.exitCode = 1; });
