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
    ok('host mirrors diag.log and pushes every mirrored view at most every 0.5 s (only world.gate is realtime)', /diag:\s*\['log'\]/.test(host) && /VIEW_INTERVAL = 0\.5/.test(host) && /REALTIME_VIEW = new Set\(\['world\.gate'\]\)/.test(host) && /every: intervalOf\(path\)/.test(host) && !/INTERVAL_VIEW\[/.test(host), null);
    // E-020: five busy watches, 5 s of world time; unthrottled (every 0) versus the host's 0.5 s rule.
    const terms = ev(`H.ops.term.list().map((t) => t.id)`);
    const thermTerm = terms.find((t) => /thermal/.test(t)) || terms[0], workTerm = terms.find((t) => /robotics/.test(t)) || terms[0];
    const five = [['work.list', [{ terminal: workTerm }]], ['thermview.summary', [thermTerm]], ['services.state', []], ['robots.list', []], ['runs.list', [{ limit: 60 }]]];
    const measure = async (every) => {
      for (const [p, a] of five) await w.send('watch', { key: p + ':' + JSON.stringify(a) + ':' + every, path: p, args: a, every });
      const from = w.messages.length;
      for (let i = 0; i < Math.round(5 / dt); i++) await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      let bytes = 0, pushes = 0;
      for (const m of w.messages.slice(from)) if (m.type === 'snapshot') for (const v of m.data.views) if (v.key.endsWith(':' + every)) { bytes += JSON.stringify(v.value).length; pushes++; }
      return { bytes, pushes };
    };
    const before = await measure(0), after = await measure(0.5);
    console.log('bytes per 5 s, five watches: before (unthrottled) ' + before.bytes + ' in ' + before.pushes + ' pushes; after (0.5 s) ' + after.bytes + ' in ' + after.pushes + ' pushes');
    ok('five watches: throttled pushes <= 2 Hz per watch (<= 5 x 11 in 5 s)', after.pushes <= 5 * 11, after);
    ok('five watches: throttling cuts bytes per 5 s to at most 60 % of unthrottled', before.pushes > 0 && after.bytes <= before.bytes * 0.6, { before, after });
    // Worker default: a watch with no interval is throttled as well.
    const dflt = await w.send('watch', { key: 'services.state:[]:default', path: 'services.state', args: [] });
    ok('worker applies the 0.5 s default when the watch names no interval', dflt && dflt.value !== undefined && /Number\.isFinite\(Number\(m\.every\)\)[^;]*: 0\.5/.test(fs.readFileSync(path.join(__dirname, '../public/endurance/js/sim-worker-runtime.js'), 'utf8')), null);
  } finally { w.close(); }
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views checks passed');
}
async function assertRejects(fn, name) { try { await fn(); ok(name, false, 'did not reject'); } catch (e) { ok(name, /not writable|not readable|unknown/.test(e.message), e.message); } }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
