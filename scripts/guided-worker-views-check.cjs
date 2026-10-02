#!/usr/bin/env node
// Note: Targeted RED/GREEN: diagnostics log is readable through the worker bridge (read-only, watched at <= 2 Hz).
// Note: Evidence class: Simulation verified (Node, candidate worker files).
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
    // Note: Watch with the same interval the main thread uses; count how often the value is re-sent.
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
    // Note: Main-thread mirror wiring (source level): view registered and interval table present.
    const host = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
    ok('host mirrors diag.log and pushes every mirrored view at most every 0.5 s (only world.gate is realtime)', /diag:\s*\['log'\]/.test(host) && /VIEW_INTERVAL = 0\.5/.test(host) && /REALTIME_VIEW = new Set\(\['world\.gate'\]\)/.test(host) && /every: intervalOf\(path\)/.test(host) && !/INTERVAL_VIEW\[/.test(host), null);
    // Note: E-020: five busy watches, 5 s of world time; unthrottled (every 0) versus the host's 0.5 s rule.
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
    // Note: Worker default: a watch with no interval is throttled as well.
    const dflt = await w.send('watch', { key: 'services.state:[]:default', path: 'services.state', args: [] });
    ok('worker applies the 0.5 s default when the watch names no interval', dflt && dflt.value !== undefined && /Number\.isFinite\(Number\(m\.every\)\)[^;]*: 0\.5/.test(fs.readFileSync(path.join(__dirname, '../public/endurance/js/sim-worker-runtime.js'), 'utf8')), null);
    // Note: F-OPS-9: control feedback text comes from the worker's event (the authority), not from the replica's own press result.
    const hostSrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
    const wired = (src) => /events:\s*\['get'\]/.test(src) && /WORKER_ONLY = new Set\(\[[^\]]*'events\.get'/.test(src) && /WORKER_ONLY\.has\(path\) \? null : original\.apply/.test(src);
    ok('F-OPS-9 host mirrors events.get and never falls back to the replica event for it', wired(hostSrc), null);
    ok('F-OPS-9 mutants: dropping the view, the worker-only rule or the null fallback is detected', !wired(hostSrc.replace("events: ['get'],", '')) && !wired(hostSrc.replace("new Set(['events.get'])", 'new Set([])')) && !wired(hostSrc.replace('WORKER_ONLY.has(path) ? null : original.apply', 'original.apply')), null);
    const cb = ev(`H.ops.power.circuit(H.ops.power.circuitOf('bnd.gate_a1_door_1')).feeder`), rid = 'bnd.gate_a1.release_a_button';
    await w.command('dispatch.call', [cb, 'open', {}, { terminal: 'term.power.prog' }]);
    await w.send('jump', { seconds: 30 });
    const press = async () => { await w.command('panelControls.operate', [rid, 'lift', { by: 'player' }]); await w.command('panelControls.operate', [rid, undefined, { by: 'player' }]); const s = await w.read('controls.state', [rid]); const e = await w.read('events.get', [s.last]); const wt = await w.send('watch', { key: 'events.get:' + JSON.stringify([s.last]), path: 'events.get', args: [s.last], every: 0.5 }); return { e, wt: wt.value }; };
    const first = await press();
    const d1 = first.e && first.e.delivered && first.e.delivered[0];
    ok('F-OPS-9 worker event of a release press is readable and carries the worker text (leaf released ... cycles left)', !!d1 && /released/.test(d1.result || '') && JSON.stringify(first.wt) === JSON.stringify(first.e), first.e);
    for (let k = 0; k < 3; k++) { await w.send('jump', { seconds: 125 }); if (k < 2) await press(); }
    const last = await press();
    const d4 = last.e && last.e.delivered && last.e.delivered[0];
    ok('F-OPS-9 worker event of the refused press names the depleted battery (E-BND-0410) through read and watch', !!d4 && d4.error === 'E-BND-0410' && /[Bb]attery depleted/.test(d4.result || '') && JSON.stringify(last.wt) === JSON.stringify(last.e), last.e);
    const wr = await w.read('events.get', ['no-such-event']).catch((e) => e);
    ok('F-OPS-9 unknown event id reads as null (no replica fallback)', wr === null, wr);
  } finally { w.close(); }
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views checks passed');
}
async function assertRejects(fn, name) { try { await fn(); ok(name, false, 'did not reject'); } catch (e) { ok(name, /not writable|not readable|unknown/.test(e.message), e.message); } }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
