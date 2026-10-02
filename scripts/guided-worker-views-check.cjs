#!/usr/bin/env node
// Note: Targeted RED/GREEN: diagnostics log is readable through the worker bridge (read-only, watched at <= 2 Hz).
// Note: Evidence class: Simulation verified (Node, candidate worker files).
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const { SRC, withMutantDir, replaceOnce } = require('./lib/mutate.cjs');
let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
// Note: --push-rates runs only the slow E-033 push-rate measurement (own manifest entry, not --fast); the default run skips it.
const PUSH_RATES_ONLY = process.argv.includes('--push-rates');
async function main() {
  if (PUSH_RATES_ONLY) {
    await gatePushRates();
    if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views push-rate checks passed');
    return;
  }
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
    // Note: RC16-hz-1: the host's own interval rule is evaluated (not regex-matched); only the wiring `every: intervalOf(path)` stays a source match.
    const ivl = hostIntervalOf(host);
    ok('host interval rule evaluated: every mirrored view 0.5 s, only world.gate realtime', !!ivl && ivl('diag.log') === 0.5 && ivl('services.state') === 0.5 && ivl('world.gateRelease') === 0.5 && ivl('world.gate') === 0, ivl && [ivl('diag.log'), ivl('world.gate'), ivl('world.gateRelease')]);
    ok('host mirrors diag.log and passes every: intervalOf(path) to each watch', /diag:\s*\['log'\]/.test(host) && /every: intervalOf\(path\)/.test(host) && !/INTERVAL_VIEW\[/.test(host), null);
    const mut = (a, b) => { const f = hostIntervalOf(host.replace(a, b)); return !!f && f('diag.log') === 0.5 && f('services.state') === 0.5 && f('world.gate') === 0 && f('world.gateRelease') === 0.5; };
    ok('hz-1 mutants: slower/faster interval, extra realtime view or realtime dropped are detected', !mut('VIEW_INTERVAL = 0.5', 'VIEW_INTERVAL = 2') && !mut("new Set(['world.gate'])", "new Set(['world.gate', 'services.state'])") && !mut("new Set(['world.gate'])", 'new Set([])') && !mut('REALTIME_VIEW.has(path) ? 0 : VIEW_INTERVAL', 'VIEW_INTERVAL') && mut('VIEW_INTERVAL = 0.5', 'VIEW_INTERVAL = 0.5'), null);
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
    // Note: B1b machine channels: lifts and belts ride the existing 4 Hz snapshot (E-020); the mirror rebuilt from the deltas equals the worker rows and no extra push type exists.
    {
      const R = 1675, th = 700 / R;
      await w.send('player', { value: { pos: [R * Math.cos(th), -1.5, R * Math.sin(th)], zone: 1 } });
      const from = w.messages.length, n = Math.round(12 / dt);
      for (let i = 0; i < n; i++) await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      const snaps = w.messages.slice(from).filter((m) => m.type === 'snapshot');
      const vals = {};
      for (const m of w.messages) for (const [key, d] of Object.entries((m.data && (m.data.machines || (m.data.state && m.data.state.machines))) || {})) { const v = vals[key] || (vals[key] = []); for (let i = 0; i < d.indices.length; i++) v[d.indices[i]] = d.values[i]; }
      const truth = (key) => ev(`(() => { const ch = H.machineChannels.find((c) => c.key === '${key}'); const o = []; ch.rows.forEach((r, i) => ch.fields.forEach((f, j) => { o[i * ch.fields.length + j] = +r.m[f] || 0; })); return o; })()`);
      const bad = {};
      const same = (key) => { const t = truth(key), v = vals[key] || []; bad[key] = t.map((x, i) => [i, x, v[i]]).filter(([, x, y]) => (y === undefined ? x !== 0 : Math.abs(y - x) >= 1e-9)).slice(0, 4); return t.length > 0 && bad[key].length === 0; };
      const liftFields = ev(`H.machineChannels.find((c) => c.key === 'lifts').fields.join()`);
      ok('machine channels: lifts and belts registered, lift fields unchanged (13)', ev(`H.machineChannels.map((c) => c.key).join()`) === 'lifts,belts' && liftFields === 'x,v,a,tq,brake,door,hatch,ring,hub,time,trips,supply,gear', liftFields);
      ok('mirror rebuilt from the snapshot deltas equals the worker rows (lifts, belts)', same('lifts') && same('belts'), bad);
      ok('a running belt reached the mirror (speed > 0)', (vals.belts || []).some((x, i) => x > 1 && i % ev(`H.machineChannels.find((c) => c.key === 'belts').fields.length`) === 0), null);
      const seconds = n * dt;
      ok('machine mirror rides the per-tick snapshot: <= 4 pushes per world second, no extra message type', snaps.length <= Math.ceil(seconds * 4) + 1 && !w.messages.slice(from).some((m) => /machine|belt|lift/.test(m.type)), { snaps: snaps.length, seconds });
    }
    // Note: F-ops-2: the watch table is an LRU (touch moves a key to the young end) and reports evicted keys so the host drops stale cached views.
    {
      const evicted = [];
      const grab = (m) => { const e = (m.data && m.data.evicted) || (m.data && m.data.state && m.data.state.evicted) || []; evicted.push(...e); };
      const from = w.messages.length;
      await w.send('watch', { key: 'lru:keep', path: 'services.state', args: [], every: 5 });
      for (let i = 0; i < 2100; i++) {
        await w.send('watch', { key: 'lru:' + i, path: 'services.state', args: [], every: 5 });
        if (i % 200 === 0) { await w.send('touch', { keys: ['lru:keep'] }); await w.send('advance', { dt, maxTicks: 1, requestId: undefined }); }
      }
      await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      for (const m of w.messages.slice(from)) grab(m);
      ok('F-ops-2 table at its cap evicts the oldest untouched watch and reports it', evicted.includes('lru:0') && evicted.length >= 1, evicted.slice(0, 5));
      ok('F-ops-2 LRU: a touched watch survives the eviction wave', !evicted.includes('lru:keep'), evicted.length);
      const wsrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/sim-worker-runtime.js'), 'utf8');
      const lruWired = (src) => /m\.type === 'touch'/.test(src) && /evicted\.push\(old\)/.test(src) && /evicted: evicted\.splice\(0\)/.test(src);
      ok('F-ops-2 mutants: dropping the touch handler, the eviction report or its delivery is detected', lruWired(wsrc) && !lruWired(wsrc.replace("m.type === 'touch'", "m.type === 'touch-x'")) && !lruWired(wsrc.replace('evicted.push(old)', 'void 0')) && !lruWired(wsrc.replace('evicted: evicted.splice(0)', '')), null);
      const hsrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
      ok('F-ops-2 host touches the keys it reads and forgets evicted views', /type: 'touch'/.test(hsrc) && /state\.evicted/.test(hsrc) && /touched\.add\(key\)/.test(hsrc), null);
    }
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
  await compatForward();
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views checks passed');
}
// Note: RC16-hz-2 / E-033: measured push rates of the two gate views; the host rule is read from 96-ops-sim-host.js, so removing world.gate from REALTIME_VIEW or making gateRelease realtime changes the measurement and fails.
async function gatePushRates() {
  const hostSrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
  const everyOf = (src, p) => { const f = hostIntervalOf(src); return f ? f(p) : NaN; };
  const run = async (src) => {
    const w = createSimulation({ seed: 731 });
    const ev = (code) => vm.runInContext(code, w.sandbox);
    try {
      await w.init(); await w.jump(5);
      const dt = ev('H.ops.clock.DT'), rid = 'bnd.gate_a1.release_a_button';
      // Note: gate 0 holds a running release (holdLeft, battery change every tick); gate 1 is requested open and closed so its leaf keeps moving.
      await w.command('panelControls.operate', [rid, 'lift', { by: 'player' }]); await w.command('panelControls.operate', [rid, undefined, { by: 'player' }]);
      await w.send('watch', { key: 'g', path: 'world.gate', args: [1], every: everyOf(src, 'world.gate') });
      await w.send('watch', { key: 'r', path: 'world.gateRelease', args: [0], every: everyOf(src, 'world.gateRelease') });
      const from = w.messages.length, n = Math.round(10 / dt), c = { g: 0, r: 0, gTicks: 0, rTicks: 0 };
      let lg = null, lr = null;
      for (let i = 0; i < n; i++) {
        if (i % 12 === 0) ev(`H.ops.world.requestGate(1, '${(i / 12) % 2 ? 'closed' : 'open'}')`);
        await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
        const g = JSON.stringify(ev('H.ops.world.gate(1)')), r = JSON.stringify(ev('H.ops.world.gateRelease(0)'));
        if (g !== lg) c.gTicks++; if (r !== lr) c.rTicks++; lg = g; lr = r;
      }
      for (const m of w.messages.slice(from)) if (m.type === 'snapshot') for (const v of m.data.views) if (v.key === 'g' || v.key === 'r') c[v.key]++;
      return Object.assign(c, { seconds: n * dt });
    } finally { w.close(); }
  };
  const good = await run(hostSrc);
  console.log('gate pushes in ' + good.seconds + ' s: world.gate ' + good.g + ' of ' + good.gTicks + ' changed ticks; gateRelease ' + good.r + ' of ' + good.rTicks + ' changed ticks');
  const realtimeOk = (c) => c.gTicks >= 10 && c.g === c.gTicks, throttledOk = (c) => c.rTicks >= 10 && c.r <= Math.ceil(c.seconds * 2) + 1 && c.r >= 1;
  ok('E-033 measured: world.gate is pushed on every tick its value changes (leaf moving, >= 10 changes)', realtimeOk(good), good);
  ok('E-033 measured: world.gateRelease is pushed at most 2 Hz although its value changes every tick', throttledOk(good), good);
  const slowGate = await run(hostSrc.replace("new Set(['world.gate'])", 'new Set([])'));
  ok('E-033 mutant: world.gate dropped from the realtime set is detected by the measurement', !realtimeOk(slowGate), slowGate);
  const fastRelease = await run(hostSrc.replace("new Set(['world.gate'])", "new Set(['world.gate', 'world.gateRelease'])"));
  ok('E-033 mutant: world.gateRelease made realtime is detected by the measurement', !throttledOk(fastRelease), fastRelease);
}
// Note: RC17-boot-2: an ops-save-compat raised while the worker restores (lateInit) must reach the host as an 'event' message; evidence class: Simulation verified.
async function compatForward() {
  const compatEvents = async (dir) => {
    const w = createSimulation({ seed: 731, directory: dir, search: '', storage: { 'endurance.run.v1': 'not a save record' } });
    try { await w.init(); return w.messages.filter((m) => m.type === 'event' && m.data && m.data.name === 'ops-save-compat'); } finally { w.close(); }
  };
  const good = await compatEvents(SRC);
  ok('RC17-boot-2: an unreadable save raised during worker init is forwarded as ops-save-compat', good.length === 1 && !!good[0].data.payload && good[0].data.payload.problem === 'unreadable', good.map((m) => m.data));
  // Note: the mutant restores the late attach (listeners after lateInit), the old behaviour.
  const src = require('node:fs').readFileSync(path.join(SRC, 'sim-worker-runtime.js'), 'utf8');
  const attach = /^ *for \(const name of forwarded\) H\.events\.on\(name,[^\n]*\n/m.exec(src);
  ok('RC17-boot-2: the forwarded-listener attach line is present exactly once', !!attach && src.split('for (const name of forwarded)').length === 2, null);
  if (!attach) return;
  const late = await withMutantDir({ edits: [['sim-worker-runtime.js', attach[0], ''], ['sim-worker-runtime.js', "    H.events.on('ops-tick'", attach[0] + "    H.events.on('ops-tick'"]], prefix: 'compat-forward' }, compatEvents);
  ok('RC17-boot-2 mutant: attaching the listeners after lateInit loses the compat event (detected)', late.length === 0, late.map((m) => m.data));
}
// Note: evaluates the host's VIEW_INTERVAL, REALTIME_VIEW and intervalOf declarations as written in 96-ops-sim-host.js.
function hostIntervalOf(src) {
  const parts = ['VIEW_INTERVAL', 'REALTIME_VIEW', 'intervalOf'].map((n) => new RegExp('^\\s*const ' + n + ' = [^\\n]*;$', 'm').exec(src));
  if (parts.some((x) => !x)) return null;
  try { return new Function(parts.map((x) => x[0]).join('\n') + '\nreturn intervalOf;')(); } catch (e) { return null; }
}
async function assertRejects(fn, name) { try { await fn(); ok(name, false, 'did not reject'); } catch (e) { ok(name, /not writable|not readable|unknown/.test(e.message), e.message); } }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
