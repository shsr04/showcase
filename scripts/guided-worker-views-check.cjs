#!/usr/bin/env node
// Targeted RED/GREEN: diagnostics log is readable through the worker bridge (read-only, watched at <= 2 Hz).
// Evidence class: Simulation verified (Node, candidate worker files).
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
async function main() {
  const w = createSimulation({ seed: 731 });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init();
    await w.jump(5);
    const code = ev(`H.ops.diag.defs()[0].code`);
    ev(`H.ops.diag.raise({ code: ${JSON.stringify(code)}, detail: 'worker-views-check' })`);
    const direct = await w.read('diag.log', []);
    ok('diag.log is readable through the worker read bridge', Array.isArray(direct) && direct.some((d) => d.detail === 'worker-views-check'), direct && direct.length);
    await assertRejects(() => w.command('diag.raise', [{ code }]), 'diag.raise stays unwritable (read-only)');
    await assertRejects(() => w.read('diag.raise', [{ code }]), 'diag.raise is not a readable view');
    // Watch with the same interval the main thread uses; count how often the value is re-sent.
    const watch = await w.send('watch', { key: 'diag.log:[]', path: 'diag.log', args: [], every: 0.5 });
    ok('watch returns the current log', watch.value.some((d) => d.detail === 'worker-views-check'), watch.value.length);
    const dt = ev(`H.ops.clock.DT`);
    let sent = 0, n = 0, e1 = 0;
    for (let i = 0; i < Math.round(3 / dt); i++) {
      // Note: a new entry on every tick makes the value differ each time; the worker may re-send it only twice a second.
      ev(`H.ops.diag.raise({ code: ${JSON.stringify(code)}, detail: 'tick-${i}' })`);
      const r = await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      n++;
    }
    const states = w.messages.filter((m) => m.type === 'snapshot').slice(-n);
    for (const m of states) if (m.data.views.some((v) => v.key === 'diag.log:[]')) sent++;
    const seconds = n * dt;
    console.log('sent', sent, 'of', n, 'ticks');
    ok('re-send rate <= 2 Hz (+1 for the first sample)', sent <= Math.ceil(seconds * 2) + 1 && sent >= 1, { sent, seconds, n });
    // Main-thread mirror wiring (source level): view registered and interval table present.
    const host = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
    ok('host mirrors diag.log with a 0.5 s interval', /diag:\s*\['log'\]/.test(host) && /'diag\.log':\s*0\.5/.test(host), null);
  } finally { w.close(); }
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views checks passed');
}
async function assertRejects(fn, name) { try { await fn(); ok(name, false, 'did not reject'); } catch (e) { ok(name, /not writable|not readable|unknown/.test(e.message), e.message); } }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
